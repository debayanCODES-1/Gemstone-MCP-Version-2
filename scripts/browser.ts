import { chromium } from "playwright";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Runtime, resourceUri } from "../src/server.js";

const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || undefined });
const runtime = new Runtime({});
const client = new Client({ name: "browser-harness", version: "1.0.0" });
const [host, tool] = InMemoryTransport.createLinkedPair();
try {
  await runtime.server().connect(tool);
  await client.connect(host);
  const page = await browser.newPage();
  page.setDefaultTimeout(6_000);
  const errors: string[] = [];
  page.on("pageerror", err => errors.push(err.message));
  const html = await readFile("dist/ui/index.html", "utf8");
  await page.route("**/*", route => route.fulfill({ contentType: "text/html", body: html }));
  await page.goto("https://gemstone.test/?demo=1");
  const select = page.getByLabel("Demo dataset");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  for (const width of [1000,375]) {
    await page.setViewportSize({ width, height: 820 });
    await select.selectOption("chart");
    await page.getByLabel("Metric", {exact:true}).selectOption("Errors");
    await button("Bars").click();
    assert.equal(await button("Bars").getAttribute("aria-pressed"), "true");
    await button("Table").click();
    assert.equal(await page.locator("tbody tr").count() > 0, true);
    await select.selectOption("table");
    await button("Service").click();
    assert.match(await page.locator("tbody tr").first().innerText(), /Analytics/);
    await page.getByLabel("Filter rows").fill("Mumbai");
    assert.equal(await page.locator("tbody tr").count(), 1);
    await select.selectOption("summary");
    await page.getByText("Platform team", {exact:true}).waitFor();
    await select.selectOption("checklist");
    await page.getByRole("checkbox").first().check();
    await page.getByText("1 of 6 complete").waitFor();
    await button("Reset").click();
    await select.selectOption("code");
    assert.match(await page.locator("pre").innerText(), /SELECT/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true);
    console.log("Five views and local controls passed at", width, "px");
  }

  // Embed the actual resource and deliver a real MCP result via the Apps handshake.
  const resource = (await client.readResource({uri:resourceUri})).contents[0];
  assert.ok("text" in resource);
  const result = await client.callTool({ name: "gemstone_present", arguments: {
    title: "Deployment checks", data: ["Run unit tests", "Sign off", "<b>Plain text</b>"]
  } });
  await page.goto("about:blank");
  await page.evaluate(({markup, result}) => {
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox","allow-scripts");
    window.addEventListener("message", event => {
      if (event.source !== frame.contentWindow) return;
      const {method, id, params} = event.data;
      if (method === "ui/initialize") {
        frame.contentWindow?.postMessage({jsonrpc:"2.0",id,result:{
          protocolVersion:params.protocolVersion,hostInfo:{name:"Test host",version:"1.0.0"},
          hostCapabilities:{},hostContext:{theme:"dark"}
        }},"*");
      } else if (method === "ui/notifications/initialized") {
        frame.contentWindow?.postMessage({jsonrpc:"2.0",method:"ui/notifications/tool-result",params:result},"*");
      }
    });
    frame.srcdoc=markup;
    document.body.append(frame);
  }, {markup:resource.text,result});
  const app = page.frameLocator("iframe");
  await app.getByText("Deployment checks").waitFor();
  await app.getByText("<b>Plain text</b>").waitFor();
  assert.equal(await app.getByRole("checkbox").count(),3);
  assert.deepEqual(errors,[]);
  console.log("Sandbox handshake and real MCP tool result passed");
} finally {
  await client.close();
  await runtime.close();
  await browser.close();
}
