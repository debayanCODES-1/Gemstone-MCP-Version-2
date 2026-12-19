import { useMemo, useState } from "react";
import { field, text, type Dataset } from "./model.js";

const formatter = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 8 });
const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumSignificantDigits: 3 });

export function Chart({ model }: { model: Dataset }) {
  const { metrics, label, rows } = model;
  const [metric, setMetric] = useState(metrics[0]!);
  const [active, setActive] = useState<number | null>(null);
  const points = useMemo(() => rows.flatMap((row, i) => {
    const value = field(row, metric);
    const name = label !== undefined ? field(row, label) : undefined;
    return typeof value === "number" && Number.isFinite(value)
      ? [{ value, name: typeof name === "string" && name ? name : "Row " + (i + 1) }] : [];
  }), [rows, metric, label]);
  const [bars, setBars] = useState(!/day|date|month|year|week|time|hour/i.test(label || ""));
  if (!points.length) return <p>No numeric values to plot.</p>;

  const n = points.length;
  const index = active ?? n - 1;
  const point = points[index]!;
  const previous = points[index - 1]?.value;
  const delta = previous ? (point.value - previous) / Math.abs(previous) * 100 : undefined;
  const low = points.reduce((min, p) => Math.min(min, p.value), 0);
  const high = points.reduce((max, p) => Math.max(max, p.value), 0);
  const scale = Math.max(Math.abs(low), high) || 1;
  const floor = low / scale;
  const span = (high / scale - floor) || 1;
  const y = (value: number) => 100 - ((value / scale - floor) / span) * 100;
  const x = (i: number) => n > 1 ? (i + 0.5) / n * 100 : 50;
  const path = points.map((p, i) => (i ? "L" : "M") + x(i) + "," + y(p.value)).join(" ");
  const tickStep = Math.max(1, Math.ceil((n - 1) / 6));
  const tickWidth = Math.min(40, 100 * tickStep / n) + "%";
  const useBars = bars || n === 1;
  return <section aria-label="Interactive chart">
    <div className="tools">
      <select aria-label="Metric" value={metric} onChange={(e) => {
        setMetric(e.target.value);
        setActive(null);
      }}>
        {metrics.map((key) => <option key={key} value={key}>{key}</option>)}
      </select>
      {n > 1 && <div className="segments" role="group" aria-label="Chart type">
        <button aria-pressed={!bars} onClick={() => setBars(false)}>Line</button>
        <button aria-pressed={bars} onClick={() => setBars(true)}>Bars</button>
      </div>}
    </div>
    <div className="readout">
      <strong>{formatter.format(point.value)}</strong>
      {delta !== undefined && Number.isFinite(delta) && <span className="delta" title="Change from previous point">
        {delta > 0 ? "+" : ""}{delta.toFixed(1)}%
      </span>}
      <span className="point-name">{point.name}</span>
    </div>
    <div className="plot">
      {[0, 25, 50, 75, 100].map((top) =>
        <div className="gridline" key={top} style={{ top: top + "%" }}>
          <span>{compact.format((floor + (1 - top / 100) * span) * scale)}</span>
        </div>)}
      <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
        <defs>
          <linearGradient id="area" x1="0" x2="0" y1="0" y2="1">
            <stop stopColor="currentColor" stopOpacity=".28" />
            <stop offset="1" stopColor="currentColor" stopOpacity=".02" />
          </linearGradient>
        </defs>
        {low < 0 && <path d={"M0 " + y(0) + "H100"} stroke="currentColor" opacity=".4" vectorEffect="non-scaling-stroke" />}
        {useBars ? points.map((p, i) => <rect key={i} x={x(i) - 30 / n}
          y={Math.min(y(0), y(p.value))} width={60 / n} height={Math.abs(y(0) - y(p.value))}
          fill="currentColor" opacity={i === index ? 1 : 0.55} />) :
          <>
            <path fill="url(#area)" d={path + "V" + y(0) + "H" + x(0) + "Z"} />
            <path fill="none" d={path} stroke="currentColor" strokeWidth="2.7" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          </>}
      </svg>
      {!useBars && <>
        <span className="guide" style={{ left: x(index) + "%", top: y(point.value) + "%" }} />
        <span className="spot" style={{ left: x(index) + "%", top: y(point.value) + "%" }} />
      </>}
      {points.map((p, i) => (i === n - 1 || (i % tickStep === 0 && n - 1 - i >= tickStep * 0.7)) &&
        <span key={i} className="tick" title={p.name} style={{
          left: x(i) + "%", width: tickWidth,
          maxWidth: i === 0 || i === n - 1 ? "calc(" + 100 / n + "% + 32px)" : undefined,
        }}>{p.name}</span>)}
      <input className="scrubber" type="range" aria-label={"Inspect " + metric}
        aria-valuetext={point.name + ", " + formatter.format(point.value)} min="0" max={n - 1}
        value={index} onChange={(e) => setActive(Number(e.target.value))}
        onPointerMove={(e) => {
          if (e.pointerType !== "mouse") return;
          const box = e.currentTarget.getBoundingClientRect();
          setActive(Math.min(n - 1, Math.max(0, Math.floor((e.clientX - box.left) / box.width * n))));
        }} />
    </div>
    {n < rows.length && <p className="hint">{rows.length - n} rows without numeric values are omitted.</p>}
  </section>;
}
