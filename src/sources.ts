import { z } from "zod";
import { dataSchema } from "./render.js";

export function sourceMap(raw = "{}"): Map<string, string> {
  try {
    const urls = z.record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/), z.string())
      .parse(JSON.parse(raw));
    const sources = new Map<string, string>();
    for (const [name, address] of Object.entries(urls)) {
      const url = new URL(address);
      const loopback = ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname);
      if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) throw Error();
      if (url.username || url.password || url.hash || sources.size >= 32) throw Error();
      sources.set(name, url.href);
    }
    return sources;
  } catch {
    throw new Error("Invalid GEMSTONE_SOURCES. Supply a JSON map of names to trusted HTTPS URLs.");
  }
}

const maxBytes = 128 * 1024;

// Endpoints are operator configuration. The caller cannot interpolate a path,
// add headers or follow a redirect to an unconfigured service.
export async function readSource(address: string) {
  const response = await fetch(address, {
    headers: { accept: "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(5_000)
  });
  const body = response.body;
  if (!response.ok || !body || Number(response.headers.get("content-length")) > maxBytes ||
      !/^application\/(?:[\w.+-]+\+)?json(?:;|$)/i.test(response.headers.get("content-type") ?? "")) {
    await body?.cancel();
    throw new Error("Expected a successful JSON response");
  }
  let size = 0;
  const chunks: Uint8Array[] = [];
  for await (const chunk of body) {
    size += chunk.length;
    if (size > maxBytes) throw new Error("Data source is too large");
    chunks.push(chunk);
  }
  return dataSchema.parse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
}
