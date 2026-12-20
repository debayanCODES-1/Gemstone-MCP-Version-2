import { randomBytes } from "node:crypto";

// Short-lived capabilities hold presentation data in process memory.
// The browser sends the ID in a POST body so it stays out of access logs.
export class BrowserViews {
  private entries = new Map<string, {value: string; expires: number}>();
  constructor(private ttl = 300_000, private capacity = 64) {}
  create(value: unknown) {
    this.prune();
    const json = JSON.stringify(value);
    if (Buffer.byteLength(json) > 128 * 1024) throw new Error("View too large");
    while (this.entries.size >= this.capacity) this.entries.delete(this.entries.keys().next().value!);
    const id = randomBytes(32).toString("hex");
    this.entries.set(id, {value:json, expires:Date.now()+this.ttl});
    return id;
  }
  get(id: string) {
    this.prune();
    const entry = this.entries.get(id);
    return entry ? JSON.parse(entry.value) : undefined;
  }
  private prune() {
    for (const [id, entry] of this.entries) if (entry.expires <= Date.now()) this.entries.delete(id);
  }
  clear() {this.entries.clear();}
}
