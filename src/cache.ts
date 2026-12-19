import { createHash } from "node:crypto";
import { Redis } from "ioredis";

type CacheOptions = {
  maxEntries?: number;
  maxBytes?: number;
  ttlMs?: number;
  redisUrl?: string;
  namespace?: string;
};

type Entry = { body: string; bytes: number; expires: number };
type Fill = { body: string; cache: "miss" | "hit" };
type Result<T> = { value: T; cache: "hit" | "miss" | "shared" | "bypass" };

function positive(value: number, name: string) {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new RangeError(`${name} must be a positive integer`);
  }
  return value;
}

function hash(text: string) {
  return createHash("sha256").update(text).digest("hex");
}

/** Read-through cache for JSON data. One instance per visibility scope. */
export class GemCache {
  private readonly maxEntries: number;
  private readonly maxBytes: number;
  private readonly ttlMs: number;
  private readonly namespace: string;
  private readonly redis?: Redis;
  private readonly lru = new Map<string, Entry>();
  private readonly pending = new Map<string, Promise<Fill>>();
  private readonly counts = {
    hits: 0, misses: 0, shared: 0, bypasses: 0, evictions: 0, redisHits: 0, redisErrors: 0,
  };
  private bytes = 0;
  private retryAt = 0;
  private connecting: Promise<void> | undefined;
  private closed = false;

  constructor(options: CacheOptions = {}) {
    this.maxEntries = positive(options.maxEntries ?? 256, "maxEntries");
    this.maxBytes = positive(options.maxBytes ?? 8 * 1024 * 1024, "maxBytes");
    this.ttlMs = positive(options.ttlMs ?? 60_000, "ttlMs");
    this.namespace = options.namespace ?? "default";
    if (options.redisUrl) {
      this.redis = new Redis(options.redisUrl, {
        lazyConnect: true,
        connectTimeout: 250,
        commandTimeout: 250,
        enableOfflineQueue: false,
        enableReadyCheck: false,
        maxRetriesPerRequest: 0,
        retryStrategy: () => null,
      });
      // Never print connection strings, command arguments or cached content.
      this.redis.on("error", () => {});
    }
  }

  async get<T>(key: string, load: () => Promise<T>, options: { bypass?: boolean } = {}): Promise<Result<T>> {
    if (this.closed) throw new Error("Cache is closed");
    if (options.bypass) {
      this.counts.bypasses++;
      return { value: await load(), cache: "bypass" };
    }

    const id = "gemstone:v1:" + hash(JSON.stringify([this.namespace, key]));
    const local = this.lru.get(id);
    if (local) {
      if (local.expires > Date.now()) {
        this.lru.delete(id);
        this.lru.set(id, local);
        this.counts.hits++;
        return { value: JSON.parse(local.body), cache: "hit" };
      }
      this.remove(id, local);
    }

    const running = this.pending.get(id);
    if (running) {
      this.counts.shared++;
      return { value: JSON.parse((await running).body), cache: "shared" };
    }

    const task = this.fill(id, load);
    this.pending.set(id, task);
    try {
      const { body, cache } = await task;
      return { value: JSON.parse(body), cache };
    } finally {
      this.pending.delete(id);
    }
  }

  private remove(id: string, entry: Entry) {
    this.lru.delete(id);
    this.bytes -= entry.bytes;
  }

  private purgeExpired(now: number) {
    for (const [id, entry] of this.lru) {
      if (entry.expires <= now) this.remove(id, entry);
    }
  }

  private remember(id: string, entry: Entry) {
    if (this.closed) return;
    const overBudget = () => this.lru.size >= this.maxEntries || this.bytes + entry.bytes > this.maxBytes;
    if (overBudget()) this.purgeExpired(Date.now());
    while (overBudget()) {
      const oldest = this.lru.entries().next().value;
      if (!oldest) return;
      this.remove(...oldest);
      this.counts.evictions++;
    }
    this.lru.set(id, entry);
    this.bytes += entry.bytes;
  }

  private async readRedis(id: string): Promise<Entry | undefined> {
    const redis = this.redis;
    if (!redis || this.retryAt > Date.now()) return;
    try {
      if (redis.status === "wait" || redis.status === "end") {
        this.connecting ??= redis.connect().finally(() => { this.connecting = undefined; });
      }
      await this.connecting;
      // The value and its remaining lifetime must describe the same version.
      const start = Date.now();
      const rows = await redis.multi().get(id).pttl(id).exec();
      if (!rows || rows[0]?.[0] || rows[1]?.[0]) throw new Error("Redis read failed");
      const wire = rows[0]?.[1];
      const ttl = rows[1]?.[1];
      if (typeof wire !== "string" || typeof ttl !== "number" || ttl <= 0) return;
      const expires = start + Math.min(ttl, this.ttlMs);
      const body = wire.slice(64);
      const bytes = Buffer.byteLength(body);
      // A checksum catches accidental corruption and records copied to another key.
      if (bytes > this.maxBytes || wire.slice(0, 64) !== hash(id + body)) return;
      JSON.parse(body);
      if (expires > Date.now()) return { body, bytes, expires };
    } catch {
      this.redisFailed();
    }
  }

  private redisFailed() {
    this.counts.redisErrors++;
    this.retryAt = Date.now() + 1_000;
  }

  private async fill<T>(id: string, load: () => Promise<T>): Promise<Fill> {
    const remote = await this.readRedis(id);
    if (remote) {
      this.remember(id, remote);
      this.counts.hits++;
      this.counts.redisHits++;
      return { body: remote.body, cache: "hit" };
    }

    this.counts.misses++;
    const body = JSON.stringify(await load());
    if (body === undefined) throw new TypeError("Cache loaders must return JSON data");
    const bytes = Buffer.byteLength(body);
    if (bytes <= this.maxBytes && !this.closed) {
      this.remember(id, { body, bytes, expires: Date.now() + this.ttlMs });
      if (this.redis && this.retryAt <= Date.now()) {
        try {
          await this.redis.set(id, hash(id + body) + body, "PX", this.ttlMs);
        } catch {
          this.redisFailed();
        }
      }
    }
    return { body, cache: "miss" };
  }

  stats() {
    this.purgeExpired(Date.now());
    return { ...this.counts, entries: this.lru.size, bytes: this.bytes, inFlight: this.pending.size };
  }

  async close(): Promise<void> {
    this.closed = true;
    this.redis?.disconnect();
    this.lru.clear();
    this.bytes = 0;
  }
}
