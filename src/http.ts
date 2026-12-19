import { timingSafeEqual } from "node:crypto";
import express, { type ErrorRequestHandler } from "express";
import { hostHeaderValidation } from "@modelcontextprotocol/sdk/server/middleware/hostHeaderValidation.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Runtime } from "./server.js";

export function httpApp(runtime: Runtime, env: NodeJS.ProcessEnv = process.env) {
  const token = env.GEMSTONE_TOKEN;
  if (!token || !/^[A-Za-z0-9_.~-]{32,256}$/.test(token)) {
    throw new Error("HTTP requires GEMSTONE_TOKEN with 32–256 URL-safe characters.");
  }
  const expected = Buffer.from("Bearer " + token);
  const hosts = (env.GEMSTONE_HOSTS ?? "127.0.0.1,localhost,[::1]").split(",").map(s => s.trim());
  const origins = new Set((env.GEMSTONE_ORIGINS ?? "").split(",").map(s => s.trim()).filter(Boolean));
  const limit = Number(env.GEMSTONE_RPM ?? 240);
  if (!Number.isSafeInteger(limit) || limit < 1) throw new Error("GEMSTONE_RPM must be a positive integer.");
  const app = express();
  app.disable("x-powered-by");
  app.use(hostHeaderValidation(hosts));
  app.get("/healthz", (_req, res) => { res.sendStatus(204); });

  // A single bearer credential defines one workspace and one rate budget.
  let resetAt = 0;
  let count = 0;
  app.use("/mcp", (req, res, next) => {
    res.set("Cache-Control", "no-store");
    const origin = req.get("origin");
    if (origin !== undefined && !origins.has(origin)) return void res.sendStatus(403);
    const supplied = Buffer.from(req.get("authorization") ?? "");
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      res.set("WWW-Authenticate", "Bearer");
      return void res.sendStatus(401);
    }
    if (req.method !== "POST") return void res.set("Allow", "POST").sendStatus(405);
    const now = Date.now();
    if (now >= resetAt) {
      count = 0;
      resetAt = now + 60_000;
    }
    if (++count > limit) {
      res.set("Retry-After", String(Math.ceil((resetAt - now) / 1000)));
      return void res.sendStatus(429);
    }
    if (!req.is("application/json")) return void res.sendStatus(415);
    next();
  });
  app.post("/mcp", express.json({ limit: "128kb", inflate: false }), async (req, res) => {
    const server = runtime.server();
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined, enableJsonResponse: true
    });
    res.once("close", () => { void server.close().catch(() => {}); });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });
  const errors: ErrorRequestHandler = (err, _req, res, _next) => {
    if (!res.headersSent) res.sendStatus([400, 413, 415].includes(err.status) ? err.status : 500);
  };
  app.use(errors);
  return app;
}
