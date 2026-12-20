import { App } from "@modelcontextprotocol/ext-apps";
import { createRoot } from "react-dom/client";
import { useEffect, useState } from "react";
import { isResult, samples, views, type Result, type View } from "./model.js";
import { Viewer } from "./views.js";
import "./style.css";
import { Workspace } from "./workspace.js";

const demo = new URLSearchParams(location.search).get("demo") === "1" ||
  (window.parent === window && location.protocol === "file:");
const cacheLabels = { hit: "Cache hit", miss: "Cache miss", shared: "Shared request", bypass: "Cache bypassed" };
const standalone = !demo && window.parent === window && ["http:","https:"].includes(location.protocol);

function Brand() {
  return <div className="brand">
    <svg viewBox="0 0 36 36" fill="none" aria-hidden="true">
      <path fill="#04956e" d="M8 4h20l7 10-17 19L1 14Z" />
      <path fill="#68e6ad" d="M1 14 8 4l3 10Z" />
      <path fill="#10bc8e" d="m8 4 10 0-7 10ZM25 14 28 4l7 10Z" />
      <path fill="#87f9c8" d="M11 14 18 4l7 10Z" />
      <path fill="#04614e" d="M25 14h10L18 33Z" />
      <path fill="#08bb85" d="M11 14h14l-7 19Z" />
      <path stroke="#fff" strokeWidth="1" d="M1 14h34M8 4l10 29L28 4M11 14l7-10 7 10" opacity=".55" />
    </svg>
    Gemstone
  </div>;
}

function Gemstone() {
  const [sample, setSample] = useState<View>("chart");
  const [incoming, setIncoming] = useState<Result>();
  const [message, setMessage] = useState("Waiting for a result…");
  const [revision, setRevision] = useState(0);
  const result = demo ? samples[sample] : incoming;

  useEffect(() => {
    if (demo || standalone) return;
    if (window.parent === window) {
      setMessage("Open this view in an MCP Apps host, or add ?demo=1 to preview sample data.");
      return;
    }
    const app = new App({ name: "Gemstone", version: "0.1.0" }, {});
    app.onhostcontextchanged = ({ theme }) => {
      if (theme) document.documentElement.dataset.theme = theme;
    };
    app.ontoolresult = ({ structuredContent, isError }) => {
      if (isError || !isResult(structuredContent)) {
        setIncoming(undefined);
        setMessage(isError ? "The tool call failed." : "This result has no Gemstone view.");
        return;
      }
      setIncoming(structuredContent);
      setRevision((value) => value + 1);
    };
    app.ontoolcancelled = () => {
      setIncoming(undefined);
      setMessage("Request cancelled.");
    };
    app.connect().then(() => {
      const theme = app.getHostContext()?.theme;
      if (theme) document.documentElement.dataset.theme = theme;
    }).catch(() => setMessage("Could not connect to the MCP Apps host."));
    return () => {
      app.ontoolresult = undefined;
      app.ontoolcancelled = undefined;
      app.onhostcontextchanged = undefined;
    };
  }, []);

  return <main>
    <header>
      <Brand />
      {demo && <select aria-label="Demo dataset" value={sample}
        onChange={(e) => setSample(e.target.value as View)}>
        {views.map((view) => <option value={view} key={view}>{samples[view].title}</option>)}
      </select>}
    </header>
    {standalone ? <Workspace/> : result ? <>
      <Viewer key={demo ? sample : revision} result={result} />
      <footer>
        <span className="status">{cacheLabels[result.meta.cache]}</span>
        <span>{result.meta.elapsedMs.toLocaleString(undefined, { maximumFractionDigits: 3 })} ms</span>
        {demo && <span className="demo-label">Sample data &amp; timing</span>}
      </footer>
    </> : <p role="status" className="empty">{message}</p>}
  </main>;
}

if (demo) document.documentElement.classList.add("demo");
createRoot(document.getElementById("root")!).render(<Gemstone />);
