import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { test, type TestContext } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { httpApp } from "../src/http.js";
import { Runtime, resourceUri } from "../src/server.js";
import { sourceMap } from "../src/sources.js";

async function listen(t: TestContext, server: Server) {
  await new Promise<void>(ok => server.listen(0, "127.0.0.1", ok));
  t.after(() => { server.close(); server.closeAllConnections(); });
  const addr = server.address();
  assert.ok(addr && typeof addr !== "string");
  return "http://127.0.0.1:" + addr.port;
}

const token = "test-only".repeat(5);
const headers = { Authorization: "Bearer " + token };
const clientInfo = { name: "gemstone-test", version: "1.0.0" };

test("stdio offers a self-contained App and text fallback without external sources", async t => {
  const client = new Client(clientInfo);
  t.after(() => client.close());
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: ["dist/index.js"], env: { GEMSTONE_SOURCES: "{}" }
  }));
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(x => x.name).sort(), ["gemstone_present", "gemstone_stats"]);
  const tool = tools.find(x => x.name === "gemstone_present")!;
  assert.deepEqual(tool.inputSchema.required, ["data"]);
  assert.equal((tool._meta?.ui as { resourceUri: string }).resourceUri, resourceUri);
  const resource = (await client.readResource({ uri: resourceUri })).contents[0];
  assert.ok("text" in resource);
  assert.equal(resource.mimeType, "text/html;profile=mcp-app");
  assert.match(String(resource.text), /<title>Gemstone/);
  assert.doesNotMatch(String(resource.text), /<script[^>]+src=/);
  const result = await client.callTool({ name: "gemstone_present", arguments: {
    data: [{city:"Delhi",sales:24},{city:"Pune",sales:13}], title: "Sales"
  } });
  assert.equal((result.structuredContent as Record<string, unknown>).view, "chart");
  assert.match(JSON.stringify(result.content), /Delhi/);
  const invalid = await client.callTool({ name: "gemstone_present", arguments: {data:"text",view:"chart"} });
  assert.equal(invalid.isError, true);
});

test("stdio with --web creates a working portable link without an Apps-capable client", async t => {
  const reservation=createServer();
  const base=await listen(t,reservation);
  await new Promise<void>(ok=>reservation.close(()=>ok()));
  const client=new Client(clientInfo);
  t.after(()=>client.close());
  await client.connect(new StdioClientTransport({
    command:process.execPath,args:["dist/index.js","--web"],
    env:{GEMSTONE_TOKEN:token,PORT:new URL(base).port}
  }));
  const result=await client.callTool({name:"gemstone_open",arguments:{data:["First","Second"]}});
  const url=JSON.stringify(result.content).match(/http:\/\/127\.0\.0\.1:\d+\/#view=[a-f0-9]{64}/)?.[0];
  assert.ok(url);
  const address=new URL(url);
  const response=await fetch(address.origin+"/view",{method:"POST",
    headers:{"Content-Type":"application/json"},body:JSON.stringify({id:address.hash.slice(6)})});
  assert.equal(response.status,200);
  assert.equal((await response.json()).view,"checklist");
  const denied=await fetch(address.origin+"/api/present",{method:"POST",
    headers:{"Content-Type":"application/json"},body:'{"data":"test"}'});
  assert.equal(denied.status,401);
});

test("HTTP honors view changes, shares one source, skips private requests and hides endpoints", async t => {
  let reads = 0;
  const upstream = await listen(t, createServer((_req, res) => {
    reads++;
    res.setHeader("Content-Type", "application/json");
    setTimeout(() => res.end('[{"day":"Mon","count":12},{"day":"Tue","count":35}]'), 80);
  }));
  const runtime = new Runtime({ GEMSTONE_SOURCES: JSON.stringify({ sales: upstream }) });
  t.after(() => runtime.close());
  const base = await listen(t, createServer(httpApp(runtime, { GEMSTONE_TOKEN: token })));
  const client = new Client(clientInfo);
  t.after(() => client.close());
  await client.connect(new StreamableHTTPClientTransport(new URL(base + "/mcp"), { requestInit: { headers } }));
  const { tools } = await client.listTools();
  assert.ok(!JSON.stringify(tools).includes(upstream));
  const load = (options: Record<string, unknown>) => client.callTool({
    name: "gemstone_source", arguments: { source: "sales", ...options }
  });
  const [a,b] = await Promise.all([load({view:"table"}),load({view:"chart"})]);
  assert.equal((a.structuredContent as Record<string, unknown>).view, "table");
  assert.equal((b.structuredContent as Record<string, unknown>).view, "chart");
  assert.equal(reads, 1);
  await load({intent:"overview"});
  assert.equal(reads, 1);
  await load({private:true});
  assert.equal(reads, 2);
  assert.equal((await load({source:"invalid"})).isError, true);
  const stats = (await client.callTool({ name:"gemstone_stats", arguments:{} })).structuredContent as Record<string, unknown>;
  assert.equal(stats?.upstreamReads, 2);
  assert.equal(stats?.bypasses, 1);
  assert.equal(Number(stats?.hits)+Number(stats?.shared), 2);
});

test("HTTP rejects invalid configuration, foreign origins, unauthorized and oversized requests", async t => {
  const runtime = new Runtime({});
  t.after(() => runtime.close());
  assert.throws(() => httpApp(runtime, { GEMSTONE_TOKEN:"short" }));
  const url = await listen(t, createServer(httpApp(runtime, { GEMSTONE_TOKEN:token, GEMSTONE_RPM:"2" }))) + "/mcp";
  assert.equal((await fetch(url)).status, 401);
  assert.equal((await fetch(url,{headers:{...headers,Origin:"https://other.invalid"}})).status, 403);
  assert.equal((await fetch(url,{headers})).status, 405);
  const post = (body: string) => fetch(url,{method:"POST",headers:{...headers,"Content-Type":"application/json"},body});
  assert.equal((await post("{")).status, 400);
  assert.equal((await post(JSON.stringify({large:"x".repeat(140000)}))).status, 413);
  assert.equal((await post("{}")).status, 429);
});

test("source constraints prevent redirects and never cache failed or excessive responses", async t => {
  for (const bad of ["http://example.org","file:///tmp","https://user:pass@example.org"]) {
    assert.throws(() => sourceMap(JSON.stringify({ bad })));
  }
  let requests=0;
  const base = await listen(t,createServer((req,res) => {
    requests++;
    res.setHeader("Content-Type","application/json");
    if(req.url==="/jump") res.writeHead(302,{Location:"/other"}).end();
    else if(req.url==="/large") { res.write("x".repeat(140000));res.end(); }
    else res.end('{"nested":{"unsupported":true}}');
  }));
  const runtime = new Runtime({ GEMSTONE_SOURCES: JSON.stringify({jump:base+"/jump",large:base+"/large",bad:base}) });
  t.after(() => runtime.close());
  for(const source of ["jump","large","bad","bad"]){
    const r=await runtime.fromSource({source,view:"auto",private:false});
    assert.equal(r.isError,true);
    assert.ok(!JSON.stringify(r).includes(base));
  }
  assert.equal(requests,4);
  assert.equal(runtime.stats().entries,0);
});
