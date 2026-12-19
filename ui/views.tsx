import { useMemo, useState } from "react";
import { Chart } from "./chart.js";
import { dataset, field, isRow, text, type Dataset, type Result, type View } from "./model.js";

const labels = { chart: "Chart", table: "Table", summary: "Summary", code: "Code", checklist: "Checklist" };
const icons = {
  table: "M3 4H21V20H3ZM3 10H21M10 10V20",
  chart: "M4 4V20H21M8 15L13 9L16 11L21 5",
  summary: "M4 5H20M4 12H20M4 19H14",
  checklist: "M3 6L5 8L9 4M12 6H21M3 17L5 19L9 15M12 17H21",
  code: "M7 6L2 12L7 18M17 6L22 12L17 18M14 4L10 20",
};

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const pageSize = 10;

function Table({ model }: { model: Dataset }) {
  const { rows, columns } = model;
  const [filter, setFilter] = useState("");
  const [sort, setSort] = useState<{ key: string; reverse: boolean }>();
  const [page, setPage] = useState(0);
  const visible = useMemo(() => {
    const query = filter.trim().toLowerCase();
    const matches = rows.filter((row) => !query || Object.values(row).some((val) => text(val).toLowerCase().includes(query)));
    if (sort) matches.sort((a, b) => {
      const left = field(a, sort.key);
      const right = field(b, sort.key);
      const cmp = typeof left === "number" && typeof right === "number"
        ? left - right : collator.compare(text(left), text(right));
      return sort.reverse ? -cmp : cmp;
    });
    return matches;
  }, [rows, sort, filter]);
  const start = page * pageSize;
  return <section aria-label="Data table">
    <div className="tools">
      <input type="search" aria-label="Filter rows" value={filter} placeholder="Filter rows…"
        onChange={(e) => { setFilter(e.target.value); setPage(0); }} />
      <span className="hint" aria-live="polite">{visible.length} {visible.length === 1 ? "row" : "rows"}</span>
    </div>
    <div className="scroll" tabIndex={0} role="region" aria-label="Scrollable results">
      <table>
        <thead><tr>{columns.map((key) =>
          <th key={key} scope="col" aria-sort={sort?.key !== key ? "none" : sort.reverse ? "descending" : "ascending"}>
            <button onClick={() => {
              setPage(0);
              setSort({ key, reverse: sort?.key === key && !sort.reverse });
            }}>{key}<span aria-hidden="true">{sort?.key !== key ? "↕" : sort.reverse ? "↓" : "↑"}</span></button>
          </th>)}</tr></thead>
        <tbody>{visible.slice(start, start + pageSize).map((row, i) => <tr key={i}>
          {columns.map((key) => <td key={key}>{text(field(row, key))}</td>)}
        </tr>)}</tbody>
      </table>
      {!visible.length && <p className="empty">No matching rows.</p>}
    </div>
    {visible.length > pageSize && <div className="tools pager">
      <button disabled={!page} onClick={() => setPage(page - 1)}>Previous</button>
      <span className="hint">Page {page + 1} of {Math.ceil(visible.length / pageSize)}</span>
      <button disabled={start + pageSize >= visible.length} onClick={() => setPage(page + 1)}>Next</button>
    </div>}
  </section>;
}

function Summary({ data, model }: { data: unknown; model: Dataset }) {
  if (Array.isArray(data)) {
    if (!data.length) return <p>No entries.</p>;
    if (model.tasks.length) return <ol>{model.tasks.map((task, i) => <li key={i}>{task}</li>)}</ol>;
    return <>
      <p className="count">{model.rows.length} rows · {model.columns.length} columns</p>
      <dl>{model.columns.map((key) => {
        const values = model.rows.map((row) => field(row, key));
        const numbers = values.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
        return <div key={key}><dt>{key}</dt><dd>{numbers.length
          ? "Min " + numbers.reduce((a, b) => Math.min(a, b)) + " · Max " + numbers.reduce((a, b) => Math.max(a, b))
          : new Set(values.filter((v) => v !== undefined).map(text)).size + " distinct values"}</dd></div>;
      })}</dl>
    </>;
  }
  if (!isRow(data)) return <p className="prose">{text(data)}</p>;
  if (!Object.keys(data).length) return <p>No fields.</p>;
  return <dl>{Object.entries(data).map(([key, value]) =>
    <div key={key}><dt>{key}</dt><dd>{text(value)}</dd></div>)}</dl>;
}

function Code({ data }: { data: unknown }) {
  const code = typeof data === "string" ? data : JSON.stringify(data, null, 2);
  const [status, setStatus] = useState("Copy");
  const [wrapped, setWrapped] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setStatus("Copied");
    } catch {
      setStatus("Select text to copy");
    }
    setTimeout(() => setStatus("Copy"), 2500);
  }
  return <section aria-label="Source">
    <div className="tools">
      <span className="hint">{code.split("\n").length} lines</span>
      <div className="segments">
        <button aria-pressed={wrapped} onClick={() => setWrapped(!wrapped)}>Wrap</button>
        <button aria-live="polite" onClick={copy}>{status}</button>
      </div>
    </div>
    <pre tabIndex={0} className={wrapped ? "wrap" : ""}><code>{code}</code></pre>
  </section>;
}

export function Viewer({ result }: { result: Result }) {
  const { data, view } = result;
  const model = useMemo(() => dataset(data), [data]);
  const options: View[] = ["summary", "code"];
  if (model.columns.length) options.unshift("table");
  if (model.tasks.length) options.unshift("checklist");
  if (model.metrics.length && Array.isArray(data)) options.unshift("chart");
  const [current, setCurrent] = useState<View>(options.includes(view) ? view : "summary");
  const [done, setDone] = useState(() => new Set<number>());
  return <>
    <h1>{result.title}</h1>
    <div className="tabs" role="group" aria-label="Result view">
      {options.map((name) =>
        <button key={name} aria-pressed={current === name} onClick={() => setCurrent(name)}>
          <svg aria-hidden="true" viewBox="0 0 24 24"><path d={icons[name]} /></svg>
          {labels[name]}
        </button>)}
    </div>
    <div className="content">
      {current === "chart" && <Chart model={model} />}
      {current === "table" && <Table model={model} />}
      {current === "summary" && <Summary model={model} data={data} />}
      {current === "code" && <Code data={data} />}
      {current === "checklist" && <section aria-label="Checklist">
        <div className="tools">
          <span aria-live="polite">{done.size} of {model.tasks.length} complete</span>
          <button onClick={() => setDone(new Set())} disabled={!done.size}>Reset</button>
        </div>
        <progress max={model.tasks.length} value={done.size} aria-label="Checklist progress" />
        {model.tasks.map((task, i) => <label key={i}>
          <input type="checkbox" checked={done.has(i)} onChange={() => {
            const updated = new Set(done);
            if (done.has(i)) updated.delete(i);
            else updated.add(i);
            setDone(updated);
          }} />
          <span>{task}</span>
        </label>)}
        <p className="hint">Changes stay in this view.</p>
      </section>}
    </div>
  </>;
}
