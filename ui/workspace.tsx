import { useEffect, useRef, useState } from "react";
import { readEvents } from "../src/events.js";
import { Viewer } from "./views.js";
import { isResult, type Result } from "./model.js";

export function Workspace() {
  const [token,setToken]=useState("");
  const [connected,setConnected]=useState(false);
  const [model,setModel]=useState<string|null>(null);
  const [error,setError]=useState("");
  const [view,setView]=useState<Result>();
  const [revision,setRevision]=useState(0);
  const [json,setJson]=useState('[{"day":"Monday","orders":42},{"day":"Tuesday","orders":63}]');
  const [prompt,setPrompt]=useState("");
  const [reuse,setReuse]=useState(false);
  const [busy,setBusy]=useState(false);
  const [text,setText]=useState("");
  const [timing,setTiming]=useState("");
  const [loadingView,setLoadingView]=useState(location.hash.startsWith("#view="));
  const controller=useRef<AbortController | null>(null);

  useEffect(() => {
    const id=new URLSearchParams(location.hash.slice(1)).get("view");
    if(!id) return;
    const abort=new AbortController();
    fetch("/view",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({id}),signal:abort.signal})
      .then(async r=>{
        if(!r.ok)throw new Error("This view has expired. Ask your assistant to create a new browser view.");
        const data:unknown=await r.json();
        if(!isResult(data))throw new Error("Invalid view");
        setView(data);
        history.replaceState(null,"",location.pathname);
      }).catch(e=>{if(!abort.signal.aborted)setError(e.message);})
      .finally(()=>setLoadingView(false));
    return ()=>abort.abort();
  },[]);
  useEffect(()=>()=>controller.current?.abort(),[]);
  const headers=()=>({"Content-Type":"application/json",Authorization:"Bearer "+token});
  async function connect(){
    setError("");
    try{
      const r=await fetch("/api/config",{headers:headers()});
      if(!r.ok)throw new Error("Could not connect. Check your Gemstone access token.");
      const data=await r.json();
      setModel(data.model);setConnected(true);
    }catch(e){setError((e as Error).message);}
  }
  async function show(){
    setError("");
    try{
      const data=JSON.parse(json);
      const r=await fetch("/api/present",{method:"POST",headers:headers(),body:JSON.stringify({data})});
      const result=await r.json();
      if(!r.ok || !isResult(result.structuredContent))throw new Error("Use supported JSON data such as flat rows or a list of strings.");
      setView(result.structuredContent);setRevision(n=>n+1);
    }catch(e){setError((e as Error).message);}
  }
  async function ask(){
    setError("");setText("");setTiming("");setBusy(true);
    const abort=new AbortController();controller.current=abort;
    let complete=false;
    try{
      const r=await fetch("/api/model",{method:"POST",headers:headers(),signal:abort.signal,
        body:JSON.stringify({messages:[{role:"user",content:prompt}],reuse})});
      if(!r.ok || !r.body)throw new Error("The model is unavailable. Check server configuration.");
      for await(const event of readEvents(r.body, 2*1024*1024)){
        const data=JSON.parse(event.data);
        if(event.event==="error")throw new Error(data.error);
        if(event.event==="delta")setText(t=>t+data.text);
        if(event.event==="done"){
          complete=true;
          setText(data.text);
          setTiming("First text "+Math.round(data.meta.firstTokenMs)+" ms · Total "+Math.round(data.meta.elapsedMs)+" ms · "+data.meta.cache);
        }
      }
      if(!complete)throw new Error("The connection ended before the answer completed.");
    }catch(e){
      setError(abort.signal.aborted?"Generation stopped. Partial text is retained.":(e as Error).message);
    }finally{setBusy(false);controller.current=null;}
  }
  async function exploreAnswer(){
    setError("");
    try{
      let data:unknown=text;
      try {data=JSON.parse(text);}catch { /* Text and source code are supported views. */ }
      const r=await fetch("/api/present",{method:"POST",headers:headers(),body:JSON.stringify({data,title:"Model answer"})});
      const result=await r.json();
      if(!r.ok || !isResult(result.structuredContent))throw new Error("This answer cannot be displayed as structured data.");
      setView(result.structuredContent);setRevision(n=>n+1);window.scrollTo({top:0,behavior:"smooth"});
    }catch(e){setError((e as Error).message);}
  }
  function disconnect(){
    controller.current?.abort();setToken("");setConnected(false);setModel(null);
    setText("");setTiming("");setError("");setView(undefined);setPrompt("");
  }

  return <>
    {loadingView && <p className="empty" role="status">Opening your view…</p>}
    {view && <Viewer key={revision} result={view}/>}
    <section className="workspace">
      <h1>Your Gemstone workspace</h1>
      <p className="hint">Explore data from any assistant, or ask your connected model.</p>
      {!connected ? <form onSubmit={e=>{e.preventDefault();void connect();}} className="connect-form">
        <label htmlFor="access-token">Gemstone access token</label>
        <input id="access-token" type="password" autoComplete="off" value={token} maxLength={256}
          onChange={e=>setToken(e.target.value)} required/>
        <button className="primary" type="submit">Connect</button>
        <p className="hint">Use your server’s GEMSTONE_TOKEN. It stays in this tab’s memory.</p>
      </form> : <>
        <div className="tools"><span className="status">Connected</span><button onClick={disconnect}>Disconnect</button></div>
        <details open>
          <summary>Explore JSON data</summary>
          <label htmlFor="json-data">Paste data</label>
          <textarea id="json-data" value={json} onChange={e=>setJson(e.target.value)} rows={4} maxLength={100000}/>
          <button className="primary" onClick={()=>void show()}>Show interactive view</button>
        </details>
        <section className="model-panel">
          <h2>Ask your model</h2>
          {model ? <p className="hint">Connected to {model}</p> :
            <p className="hint">To enable generation, set GEMSTONE_MODEL_BASE_URL, GEMSTONE_MODEL_ID and, if required, GEMSTONE_MODEL_API_KEY on the server.</p>}
          <form onSubmit={e=>{e.preventDefault();void ask();}}>
            <label htmlFor="model-prompt">Your request</label>
            <textarea id="model-prompt" rows={3} maxLength={16000} value={prompt} disabled={busy || !model}
              onChange={e=>setPrompt(e.target.value)} placeholder="Explain the data or ask a question…" required/>
            <label className="reuse-option"><input type="checkbox" checked={reuse} disabled={busy} onChange={e=>setReuse(e.target.checked)}/>
              Reuse identical answers within this workspace</label>
            <div className="tools">
              <button className="primary" disabled={busy || !model || !prompt.trim()}>Generate</button>
              {busy && <button type="button" onClick={()=>controller.current?.abort()}>Stop</button>}
            </div>
          </form>
          {(text||busy) && <div className="answer" aria-busy={busy}><p className="prose">{text || "Waiting for the model…"}</p></div>}
          {timing && <p className="hint" role="status">{timing}</p>}
          {timing && !busy && <button onClick={()=>void exploreAnswer()}>Explore answer</button>}
        </section>
      </>}
      {error && <p className="workspace-error" role="alert">{error}</p>}
    </section>
  </>;
}
