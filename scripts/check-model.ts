import { ModelService } from "../src/model.js";
if (!process.env.GEMSTONE_MODEL_BASE_URL || !process.env.GEMSTONE_MODEL_ID) {
  console.error("Set GEMSTONE_MODEL_BASE_URL and GEMSTONE_MODEL_ID, plus GEMSTONE_MODEL_API_KEY if required.");
  process.exitCode=1;
} else {
  const model=new ModelService(process.env);
  try {
    const result=await model.run({messages:[{role:"user",content:"Reply with a short greeting."}],reuse:false},()=>{});
    console.log("Live streaming provider completed successfully.");
    console.log(JSON.stringify({model:result.model,characters:result.text.length,...result.meta},null,2));
  } catch {
    console.error("Provider verification failed. Check endpoint, model, credentials, token field and network access.");
    process.exitCode=1;
  } finally {await model.close();}
}
