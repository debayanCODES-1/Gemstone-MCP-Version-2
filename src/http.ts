import { timingSafeEqual } from "node:crypto";
import express, { type ErrorRequestHandler } from "express";
import { hostHeaderValidation } from "@modelcontextprotocol/sdk/server/middleware/hostHeaderValidation.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Runtime } from "./server.js";
import { modelInput } from "./model.js";
import { inputSchema } from "./render.js";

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
  app.get("/", async (_req, res) => {
    res.set({
      "Cache-Control":"no-store",
      "Referrer-Policy":"no-referrer",
      "X-Content-Type-Options":"nosniff",
      "Content-Security-Policy":"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src data:; base-uri 'none'; frame-ancestors 'none'"
    });
    res.type("html").send(await runtime.uiHtml());
  });
  // A valid random view capability grants access only to that presentation.
  app.post("/view", express.json({limit:"1kb",inflate:false}), (req, res) => {
    res.set("Cache-Control","no-store");
    if (typeof req.body?.id !== "string" || !/^[a-f0-9]{64}$/.test(req.body.id)) return void res.sendStatus(400);
    const view = runtime.views.get(req.body.id);
    if (!view) return void res.status(410).json({error:"View expired or unavailable"});
    res.json(view);
  });

  // A single bearer credential defines one workspace and one rate budget.
  let resetAt = 0;
  let count = 0;
  app.use(["/mcp", "/api"], (req, res, next) => {
    res.set("Cache-Control", "no-store");
    const origin = req.get("origin");
    const sameOrigin = req.protocol + "://" + req.get("host");
    if (origin !== undefined && origin !== sameOrigin && !origins.has(origin)) return void res.sendStatus(403);
    const supplied = Buffer.from(req.get("authorization") ?? "");
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      res.set("WWW-Authenticate", "Bearer");
      return void res.sendStatus(401);
    }
    if (req.method === "GET" && req.originalUrl === "/api/config") return void next();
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
  app.get("/api/config", (_req,res) => res.json({model:runtime.model?.model ?? null}));
  app.post("/api/present", express.json({limit:"128kb",inflate:false}), (req,res) => {
    const parsed = inputSchema.safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({error:"Invalid presentation data"});
    const result = runtime.present(parsed.data);
    res.status(result.isError ? 400 : 200).json(result);
  });
  app.post("/api/model", express.json({limit:"64kb",inflate:false}), async (req,res) => {
    const parsed = modelInput.safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({error:"Invalid model messages"});
    if (!runtime.model) return void res.status(503).json({error:"Configure GEMSTONE_MODEL_BASE_URL and GEMSTONE_MODEL_ID on the server"});
    const cancel = new AbortController();
    res.once("close", () => cancel.abort());
    res.set({"Content-Type":"text/event-stream","Cache-Control":"no-store","X-Accel-Buffering":"no"});
    res.flushHeaders();
    const send = (event:string, data:unknown) => {
      if (res.destroyed || cancel.signal.aborted) return;
      if (res.writableLength > 256*1024) {cancel.abort();res.destroy();return;}
      res.write("event: "+event+"\ndata: "+JSON.stringify(data)+"\n\n");
    };
    const heartbeat = setInterval(() => {if(!res.destroyed) res.write(": keepalive\n\n");}, 10_000);
    try {
      const answer = await runtime.model.run(parsed.data, text => send("delta",{text}), cancel.signal);
      send("done",answer);
    } catch {send("error",{error:"Model request failed or was cancelled. Check server configuration and provider limits."});}
    finally {clearInterval(heartbeat);res.end();}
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
