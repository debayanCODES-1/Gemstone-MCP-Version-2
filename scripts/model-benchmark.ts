import assert from "node:assert/strict";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { ModelService } from "../src/model.js";
let calls=0;
const provider=createServer(async(req,res)=>{
  for await (const _ of req) { /* Drain the bounded request. */ }
  calls++;res.setHeader("Content-Type","text/event-stream");
  await delay(40);
  res.write('data: {"choices":[{"delta":{"content":"Hello"},"finish_reason":null}]}\n\n');
  await delay(100);
  res.end('data: {"choices":[{"delta":{"content":" world"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
});
await new Promise<void>(ok=>provider.listen(0,"127.0.0.1",ok));
const port=(provider.address() as {port:number}).port;
const model=new ModelService({GEMSTONE_MODEL_BASE_URL:"http://127.0.0.1:"+port+"/v1",GEMSTONE_MODEL_ID:"simulation"});
const request=(text:string,reuse=false)=>model.run({messages:[{role:"user",content:text}],reuse},()=>{});
try {
  const cold=await request("warm-me",true);
  const hit=await request("warm-me",true);
  const before=calls;
  const burst=await Promise.all(Array.from({length:20},()=>request("concurrent",true)));
  assert.equal(calls-before,1);
  assert.equal(burst.filter(x=>x.meta.cache==="shared").length,19);
  console.log("SIMULATED provider: 40 ms before first text, 100 ms more before completion. No live model benchmark.");
  console.table([cold,hit].map(x=>({cache:x.meta.cache,firstTextMs:x.meta.firstTokenMs.toFixed(2),completeMs:x.meta.elapsedMs.toFixed(2)})));
  console.log("20 opt-in identical callers caused one generation.");
}finally{
  await model.close();provider.close();provider.closeAllConnections();
}
