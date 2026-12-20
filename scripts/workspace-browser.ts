import { chromium } from "playwright";
import { createServer, type Server } from "node:http";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Runtime } from "../src/server.js";
import { httpApp } from "../src/http.js";

async function listen(server:Server) {
  await new Promise<void>(ok=>server.listen(0,"127.0.0.1",ok));
  const address=server.address();assert.ok(address&&typeof address!=="string");
  return "http://127.0.0.1:"+address.port;
}
let requests=0, cancellations=0;
let complete:()=>void=()=>{};
const upstream=createServer(async(req,res)=>{
  let raw="";for await(const part of req)raw+=part;
  const input=JSON.parse(raw);requests++;
  assert.equal(input.model,"browser-fixture");
  assert.equal(input.max_completion_tokens,1024);
  res.setHeader("Content-Type","text/event-stream");
  const send=(text:string,finish:string|null=null)=>res.write("data: "+JSON.stringify({
    choices:[{delta:{content:text},finish_reason:finish}]
  })+"\n\n");
  send("First text is visible.");
  complete=()=>{send(" The answer is complete.","stop");res.end("data: [DONE]\n\n");};
  res.on("close",()=>{if(!res.writableEnded)cancellations++;});
});
const source=await listen(upstream);
const runtime=new Runtime({GEMSTONE_MODEL_BASE_URL:source+"/v1",GEMSTONE_MODEL_ID:"browser-fixture"});
const token="workspace-test-token".repeat(3);
const server=createServer(httpApp(runtime,{GEMSTONE_TOKEN:token}));
const base=await listen(server);
runtime.browserBase=base;
const browser=await chromium.launch({channel:process.env.CHROME_CHANNEL||undefined});
const client=new Client({name:"text-only-host",version:"1.0.0"});
try{
  await client.connect(new StreamableHTTPClientTransport(new URL(base+"/mcp"),{
    requestInit:{headers:{Authorization:"Bearer "+token}}
  }));
  const page=await browser.newPage({viewport:{width:1000,height:1000}});
  const errors:string[]=[];page.on("pageerror",e=>errors.push(e.message));
  await page.goto(base);
  await page.getByLabel("Gemstone access token").fill(token);
  await page.getByRole("button",{name:"Connect",exact:true}).click();
  await page.getByRole("button",{name:"Show interactive view"}).click();
  await page.getByLabel("Interactive chart").waitFor();
  await page.getByRole("button",{name:"Table",exact:true}).click();
  assert.equal(await page.locator("tbody tr").count(),2);

  await page.getByLabel("Your request",{exact:true}).fill("stream");
  await page.getByLabel("Reuse identical answers within this workspace").check();
  await page.getByRole("button",{name:"Generate",exact:true}).click();
  await page.getByText("First text is visible.",{exact:true}).waitFor();
  assert.equal(await page.getByRole("button",{name:"Stop",exact:true}).isVisible(),true);
  complete();
  await page.getByText("First text is visible. The answer is complete.",{exact:true}).waitFor();
  await page.getByRole("status").filter({hasText:"Total"}).waitFor();
  assert.equal(requests,1);
  await page.getByRole("button",{name:"Generate",exact:true}).click();
  await page.getByRole("status").filter({hasText:"hit"}).waitFor();
  assert.equal(requests,1);
  await page.getByRole("button",{name:"Explore answer",exact:true}).click();
  await page.getByRole("heading",{name:"Model answer",exact:true}).waitFor();

  const answer=await client.callTool({name:"gemstone_ask",arguments:{messages:[{role:"user",content:"stream"}],reuse:true}});
  assert.equal((answer.structuredContent as {meta:{cache:string}}).meta.cache,"hit");
  assert.equal(requests,1);
  await page.getByLabel("Your request",{exact:true}).fill("cancel");
  await page.getByRole("button",{name:"Generate",exact:true}).click();
  await page.getByText("First text is visible.",{exact:true}).waitFor();
  await page.getByRole("button",{name:"Stop",exact:true}).click();
  await page.getByRole("alert").filter({hasText:"stopped"}).waitFor();
  await page.waitForTimeout(100);
  assert.equal(cancellations,1);
  assert.equal(await page.evaluate(()=>localStorage.length+sessionStorage.length),0);

  const link=await client.callTool({name:"gemstone_open",arguments:{
    title:"Portable release checklist",data:["Validate release","Review metrics","<b>Plain text</b>"]
  }});
  const contents=JSON.stringify(link.content);
  const url=contents.match(/http:\/\/127\.0\.0\.1:\d+\/#view=[a-f0-9]{64}/)?.[0];
  assert.ok(url);
  const portable=await browser.newPage({viewport:{width:375,height:900}});
  await portable.goto(url);
  await portable.getByRole("heading",{name:"Portable release checklist"}).waitFor();
  await portable.getByRole("checkbox").first().check();
  await portable.getByText("1 of 3 complete").waitFor();
  assert.equal(portable.url(),base+"/");
  assert.equal(await portable.locator("b").count(),0);
  if(process.env.SCREENSHOT_DIR){
    await portable.screenshot({path:process.env.SCREENSHOT_DIR+"/portable.png",fullPage:true});
    await page.screenshot({path:process.env.SCREENSHOT_DIR+"/workspace.png",fullPage:true});
  }
  await page.getByRole("button",{name:"Disconnect",exact:true}).click();
  assert.equal(await page.getByLabel("Gemstone access token").inputValue(),"");
  assert.deepEqual(errors,[]);
  console.log("Browser JSON view, early model text, reuse, cancellation, MCP ask and portable link all passed.");
}finally{
  await client.close();await browser.close();await runtime.close();
  server.close();server.closeAllConnections();upstream.close();upstream.closeAllConnections();
}
