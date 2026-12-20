import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { Runtime } from "./server.js";
import { httpApp } from "./http.js";

async function start() {
  const runtime = new Runtime();
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && !["--http","--web"].includes(args[0]))) {
    throw new Error("Usage: node dist/index.js [--http|--web]");
  }
  const stops: (() => Promise<void>)[] = [];
  let stopping = false;
  if (args.length) {
    const host = process.env.GEMSTONE_BIND ?? "127.0.0.1";
    const port = Number(process.env.PORT ?? 8787);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error("Invalid port");
    const url = new URL(process.env.GEMSTONE_PUBLIC_URL ?? "http://127.0.0.1:" + port);
    if ((url.protocol !== "https:" && !(url.protocol === "http:" &&
       ["localhost","127.0.0.1","[::1]"].includes(url.hostname))) ||
       url.username || url.password || url.search || url.hash || url.pathname !== "/") {
      throw new Error("GEMSTONE_PUBLIC_URL must be an HTTPS origin or loopback HTTP origin");
    }
    runtime.browserBase = url.origin;
    const app = httpApp(runtime);
    const listener = app.listen(port, host);
    await new Promise<void>((resolve, reject) => {
      listener.once("listening", resolve);
      listener.once("error", reject);
    });
    console.error("Gemstone browser workspace on " + url.origin);
    listener.requestTimeout = 15_000;
    listener.headersTimeout = 10_000;
    stops.push(() => new Promise(resolve => {
      listener.close(() => resolve());
      listener.closeAllConnections();
    }));
  }
  if (args[0] !== "--http") {
    const server = runtime.server();
    await server.connect(new StdioServerTransport());
    stops.push(async () => { await server.close(); process.stdin.pause(); });
    process.stdin.once("end", () => { void shutdown(); });
  }
  async function shutdown() {
    if (stopping) return;
    stopping = true;
    await Promise.all(stops.map(stop => stop()));
    await runtime.close();
  }
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
}

start().catch(() => {
  console.error("Gemstone startup failed. Check the model, HTTP, source and cache configuration.");
  process.exitCode = 1;
});
