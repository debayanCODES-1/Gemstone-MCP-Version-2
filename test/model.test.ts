import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { ModelService, modelInput } from "../src/model.js";
import { BrowserViews } from "../src/views.js";

async function fixture(t: TestContext) {
  const calls: any[]=[];
  let cancelled=0;
  const server=createServer(async(req,res)=>{
    let body="";
    for await (const part of req) body+=part;
    const input=JSON.parse(body);calls.push(input);
    assert.equal(req.url,"/v1/chat/completions");
    assert.equal(req.headers.authorization,"Bearer test-provider-key");
    res.setHeader("Content-Type","text/event-stream");
    const send=(delta:object, reason:string|null=null)=>res.write("data: "+JSON.stringify({
      choices:[{delta,finish_reason:reason}]
    })+"\r\n\r\n");
    const prompt=input.messages.at(-1).content;
    res.on("close",()=>{if(!res.writableEnded)cancelled++;});
    if(prompt==="provider-error"){res.statusCode=429;res.end('{"error":"private error detail"}');return;}
    if(prompt==="stall"){res.flushHeaders();return;}
    if(prompt==="broken"){send({content:"Partial"});res.end();return;}
    await delay(25);
    // Fragment both the JSON envelope and UTF-8 bytes.
    const bytes=Buffer.from('data: {"choices":[{"delta":{"content":"Hello 🌍"},"finish_reason":null}]}\n\n');
    for(const chunk of [bytes.subarray(0,72),bytes.subarray(72,74),bytes.subarray(74)])res.write(chunk);
    await delay(90);
    if(!res.destroyed){send({content:"!"});send({},prompt==="limit"?"length":"stop");res.end("data: [DONE]\n\n");}
  });
  await new Promise<void>(ok=>server.listen(0,"127.0.0.1",ok));
  t.after(()=>{server.close();server.closeAllConnections();});
  const addr=server.address();assert.ok(addr&&typeof addr!=="string");
  const service=new ModelService({
    GEMSTONE_MODEL_BASE_URL:"http://127.0.0.1:"+addr.port+"/v1", GEMSTONE_MODEL_ID:"fixture",
    GEMSTONE_MODEL_API_KEY:"test-provider-key", GEMSTONE_MODEL_TIMEOUT_MS:"800",
    GEMSTONE_MODEL_MAX_TOKENS:"128"
  });
  t.after(()=>service.close());
  return {service,calls,cancelled:()=>cancelled};
}
const input=(text="normal",reuse=false)=>modelInput.parse({messages:[{role:"user",content:text}],reuse});

test("streams before completion, uses fixed output budget, and reuses only opt-in complete answers",async t=>{
  const {service,calls}=await fixture(t);
  let finished=false,receivedEarly=false,text="";
  const first=await service.run(input("normal",true),delta=>{receivedEarly ||= !finished;text+=delta;});
  finished=true;
  assert.equal(first.text,"Hello 🌍!");assert.equal(text,first.text);assert.ok(receivedEarly);
  assert.ok(first.meta.firstTokenMs<first.meta.elapsedMs);
  assert.equal(calls[0].max_completion_tokens,128);
  const hit=await service.run(input("normal",true),()=>{});
  assert.equal(hit.meta.cache,"hit");assert.equal(calls.length,1);
  await service.run(input("normal"),()=>{});
  assert.equal(calls.length,2);
  const changed=modelInput.parse({messages:[{role:"assistant",content:"context"},{role:"user",content:"normal"}],reuse:true});
  await service.run(changed,()=>{});
  assert.equal(calls.length,3);
});

test("shared callers receive the complete prefix and one cancellation does not stop another",async t=>{
  const {service,calls}=await fixture(t);
  const cancel=new AbortController();
  let early!:()=>void;
  const ready=new Promise<void>(r=>early=r);
  const first=service.run(input("same",true),()=>early(),cancel.signal);
  const rejection=assert.rejects(first,/cancelled/);
  await ready;
  let text="";
  const second=service.run(input("same",true),part=>text+=part);
  cancel.abort();
  await rejection;
  const answer=await second;
  assert.equal(answer.meta.cache,"shared");
  assert.equal(text,"Hello 🌍!");assert.equal(calls.length,1);
});

test("failure, truncation, timeout and cancellation are never cached",async t=>{
  const {service,calls,cancelled}=await fixture(t);
  for(const prompt of ["provider-error","broken","limit","stall"]) {
    await assert.rejects(service.run(input(prompt,true),()=>{}));
    await assert.rejects(service.run(input(prompt,true),()=>{}));
  }
  assert.equal(calls.length,8);
  const abort=new AbortController();
  const pending=service.run(input("cancel",true),()=>abort.abort(),abort.signal);
  await assert.rejects(pending);
  await delay(20);
  assert.ok(cancelled()>0);
  const retry=await service.run(input("cancel",true),()=>{});
  assert.equal(retry.meta.cache,"miss");
});

test("inputs and model configuration are bounded",()=>{
  assert.throws(()=>modelInput.parse({messages:[{role:"system",content:"override"}]}));
  assert.throws(()=>modelInput.parse({messages:[{role:"user",content:"a".repeat(17000)}]}));
  assert.throws(()=>new ModelService({GEMSTONE_MODEL_BASE_URL:"http://example.com",GEMSTONE_MODEL_ID:"m"}));
  assert.throws(()=>new ModelService({GEMSTONE_MODEL_BASE_URL:"https://example.com/v1",GEMSTONE_MODEL_ID:"m",GEMSTONE_MODEL_TOKEN_FIELD:"invalid"}));
  assert.equal(input().reuse,false);
});

test("browser capabilities expire, evict old entries, isolate copies and clear on shutdown",t=>{
  let now=1000;t.mock.method(Date,"now",()=>now);
  const views=new BrowserViews(100,2);
  const a=views.create({data:"private"});
  const copy=views.get(a);copy.data="changed";assert.equal(views.get(a).data,"private");
  views.create({data:"second"});views.create({data:"third"});
  assert.equal(views.get(a),undefined);
  const latest=views.create({data:"latest"});now+=101;
  assert.equal(views.get(latest),undefined);
  const id=views.create("x");views.clear();assert.equal(views.get(id),undefined);
});
