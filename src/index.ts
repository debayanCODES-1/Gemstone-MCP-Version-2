import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { Runtime } from "./server.js";
import { httpApp } from "./http.js";

async function start() {
  const runtime = new Runtime();
  const args = process.argv.slice(2);
  let stop: () => Promise<void>;
  if (args.length === 1 && args[0] === "--http") {
    const host = process.env.GEMSTONE_BIND ?? "127.0.0.1";
    const port = Number(process.env.PORT ?? 8787);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error("Invalid port");
    const app = httpApp(runtime);
    const listener = app.listen(port, host, () => console.error("Gemstone HTTP listening on port " + port));
    listener.requestTimeout = 15_000;
    listener.headersTimeout = 10_000;
    stop = () => new Promise(resolve => { listener.close(() => resolve()); });
  } else if (!args.length) {
    const server = runtime.server();
    await server.connect(new StdioServerTransport());
    stop = async () => { await server.close(); process.stdin.pause(); };
    process.stdin.once("end", () => { void shutdown(); });
  } else {
    throw new Error("Usage: node dist/index.js [--http]");
  }
  let stopping = false;
  async function shutdown() {
    if (stopping) return;
    stopping = true;
    await stop();
    await runtime.close();
  }
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
}

start().catch(error => {
  console.error("Gemstone startup failed:", error.message);
  process.exitCode = 1;
});
