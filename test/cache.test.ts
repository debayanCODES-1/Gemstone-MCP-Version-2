import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:net";
import { test } from "node:test";
import { Redis } from "ioredis";
import { GemCache } from "../src/cache.js";

test("same-key misses share work and callers get independent JSON values", async () => {
  const cache = new GemCache();
  let calls = 0;
  const load = async () => ({ items: [++calls] });
  const batch = await Promise.all(Array.from({ length: 20 }, () => cache.get("k", load)));
  assert.equal(batch[0].cache, "miss");
  assert.equal(batch.filter(r => r.cache === "shared").length, 19);
  assert.equal(calls, 1);
  batch[0].value.items.push(2);
  assert.deepEqual(batch[1].value, { items: [1] });
  assert.deepEqual(await cache.get("k", load), { cache: "hit", value: { items: [1] } });
  assert.equal(cache.stats().inFlight, 0);
});

test("a loader rejection releases the key for a retry", async () => {
  const cache = new GemCache();
  const fail = async () => { throw new Error("source offline"); };
  await Promise.all([assert.rejects(cache.get("k", fail), /source offline/),
    assert.rejects(cache.get("k", fail), /source offline/)]);
  assert.equal(cache.stats().inFlight, 0);
  assert.equal(cache.stats().entries, 0);
  assert.deepEqual(await cache.get("k", async () => null), { cache: "miss", value: null });
});

test("private calls bypass hits, sharing and storage", async () => {
  const cache = new GemCache();
  await cache.get("k", async () => "public");
  let count = 0;
  const secret = () => cache.get("k", async () => ++count, { bypass: true });
  assert.deepEqual(await Promise.all([secret(), secret()]), [
    { cache: "bypass", value: 1 }, { cache: "bypass", value: 2 },
  ]);
  assert.equal((await cache.get("k", async () => "changed")).value, "public");
  assert.equal(cache.stats().bypasses, 2);
});

test("local hits do not refresh the expiry deadline", async t => {
  let now = 10;
  t.mock.method(Date, "now", () => now);
  const cache = new GemCache({ ttlMs: 100 });
  const read = () => cache.get("k", async () => now);
  await read();
  now = 109;
  assert.equal((await read()).value, 10);
  now = 110;
  assert.deepEqual(await read(), { value: 110, cache: "miss" });
  now = 210;
  assert.equal(cache.stats().bytes, 0);
});

test("LRU honors both entry count and UTF-8 byte limits", async () => {
  const lru = new GemCache({ maxEntries: 2 });
  const read = (key: string) => lru.get(key, async () => key);
  for (const key of ["a", "b", "a", "c"]) await read(key);
  assert.equal(lru.stats().evictions, 1);
  assert.equal((await read("a")).cache, "hit");
  assert.equal((await read("b")).cache, "miss");

  const tiny = new GemCache({ maxBytes: 6 });
  await tiny.get("x", async () => "é");
  assert.equal(tiny.stats().bytes, 4); // quotes plus two UTF-8 bytes
  await tiny.get("y", async () => "abc");
  assert.equal(tiny.stats().evictions, 1);
  await tiny.get("oversized", async () => "abcdef");
  assert.equal(tiny.stats().entries, 1);
  assert.equal(tiny.stats().bytes, 5);
  assert.equal((await tiny.get("y", async () => "")).cache, "hit");
});

test("invalid capacities fail fast and close releases entries", async () => {
  for (const options of [{ maxBytes: 0 }, { ttlMs: NaN }, { maxEntries: -1 }]) {
    assert.throws(() => new GemCache(options), RangeError);
  }
  const cache = new GemCache();
  await cache.get("key", async () => "data");
  await cache.close();
  assert.equal(cache.stats().entries, 0);
  await assert.rejects(cache.get("key", async () => "data"), /closed/);
});

test("Redis failure falls back to the source and memory", async t => {
  const server = createServer(socket => socket.destroy());
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.close(); });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const cache = new GemCache({ redisUrl: `redis://127.0.0.1:${address.port}` });
  t.after(() => cache.close());
  const load = async () => 42;
  assert.equal((await cache.get("k", load)).cache, "miss");
  assert.equal((await cache.get("k", load)).cache, "hit");
  assert.ok(cache.stats().redisErrors >= 1);
});

const redisUrl = process.env.TEST_REDIS_URL;
test("Redis shares values within a namespace, respects TTL and rejects corrupt data",
  { skip: !redisUrl }, async t => {
    const namespace = randomUUID();
    const key = "example";
    const id = (ns: string) => "gemstone:v1:" +
      createHash("sha256").update(JSON.stringify([ns, key])).digest("hex");
    const redis = new Redis(redisUrl!);
    const create = (ns = namespace) => {
      const cache = new GemCache({ redisUrl, namespace: ns });
      t.after(() => cache.close());
      return cache;
    };
    const other = randomUUID();
    t.after(async () => {
      try { await redis.del(id(namespace), id(other)); } finally { redis.disconnect(); }
    });

    assert.equal((await create().get(key, async () => "first")).cache, "miss");
    assert.equal((await create(other).get(key, async () => "other")).cache, "miss");
    await redis.pexpire(id(namespace), 5_000);
    const second = create();
    assert.deepEqual(await second.get(key, async () => "unexpected"), { cache: "hit", value: "first" });
    assert.equal(second.stats().redisHits, 1);
    const future = Date.now() + 5_001;
    const clock = t.mock.method(Date, "now", () => future);
    assert.equal(second.stats().entries, 0);
    clock.mock.restore();

    await redis.set(id(namespace), "damaged", "PX", 5_000);
    assert.deepEqual(await create().get(key, async () => "fixed"), { cache: "miss", value: "fixed" });
  });
