import assert from "node:assert/strict";
import { createServer } from "node:http";
import { performance } from "node:perf_hooks";
import { Runtime } from "../src/server.js";

// Fixed latency and loopback keep the benchmark independent of public APIs.
let requests = 0;
const origin = createServer((_req,res) => {
  requests++;
  res.setHeader("Content-Type","application/json");
  setTimeout(() => res.end('[{"region":"North","orders":34},{"region":"South","orders":55}]'), 40);
});
await new Promise<void>(resolve => origin.listen(0,"127.0.0.1",resolve));
const addr=origin.address();
assert.ok(addr && typeof addr!=="string");
const url="http://127.0.0.1:"+addr.port;
const runtime=new Runtime({ GEMSTONE_SOURCES:JSON.stringify({sales:url,burst:url+"/burst"}) });
async function measure(source:string, bypass:boolean){
  const start=performance.now();
  const result=await runtime.fromSource({source,private:bypass,view:"auto"});
  assert.ok(!result.isError);
  return performance.now()-start;
}
async function sample(bypass:boolean){
  const times=[];
  for(let i=0;i<25;i++) times.push(await measure("sales",bypass));
  times.sort((a,b)=>a-b);
  return {medianMs:times[12].toFixed(3),p95Ms:times[23].toFixed(3)};
}
try {
  await measure("sales", true);
  const uncached=await sample(true);
  await measure("sales",false);
  const before=requests;
  const cached=await sample(false);
  assert.equal(requests,before);
  await Promise.all(Array.from({length:20},()=>measure("burst",false)));
  assert.equal(requests-before,1);
  assert.equal(runtime.stats().shared,19);
  console.log("Loopback source with 40 ms delay, 25 samples per condition. Excludes model and host latency.");
  console.table({uncached,cached});
  console.log("20 simultaneous cold calls generated",requests-before,"upstream request.");
} finally {
  await runtime.close();
  origin.close();
}
