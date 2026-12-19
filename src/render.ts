import { z } from "zod";

const maxRows = 500;
const maxColumns = 32;
const maxDataBytes = 96 * 1024;
const field = z.string().min(1).max(80).regex(/^[^\x00-\x1f\x7f]+$/)
  .refine(name => name.trim().length > 0 && !["prototype", "constructor"].includes(name),
    "Use nonempty, safe column names.");
const scalar = z.union([z.string().max(2_000), z.number().finite(), z.boolean(), z.null()]);
// Zod drops __proto__ from records before validating key names. Reject it
// before parsing so malformed records cannot silently change shape.
const record = z.preprocess(row => {
  if (row && typeof row === "object" && Object.hasOwn(row, "__proto__")) return null;
  return row;
}, z.record(field, scalar)).refine(row => {
  const count = Object.keys(row).length;
  return count > 0 && count <= maxColumns;
}, "Each record must have 1 to 32 fields.");

export const dataSchema = z.union([
  z.string().max(32_768).regex(/\S/),
  record,
  z.array(z.string().max(2_000).regex(/\S/)).min(1).max(maxRows),
  z.array(record).min(1).max(maxRows).refine(rows => {
    const keys = new Set(rows.flatMap(Object.keys));
    return keys.size <= maxColumns;
  }, "Use at most 32 different fields across all rows."),
]).refine(data => Buffer.byteLength(JSON.stringify(data)) <= maxDataBytes,
  "Data must fit in 96 KiB of JSON.").nonoptional();

export const inputSchema = z.object({
  data: dataSchema.describe("Text, a flat object, a list of tasks, or rows of scalar values."),
  title: z.string().trim().min(1).max(120).regex(/^[^\r\n]+$/).optional(),
  intent: z.string().trim().max(500).optional()
    .describe("What the user wants to do, such as compare revenue or inspect rows."),
  view: z.enum(["auto", "summary", "table", "chart", "checklist", "code"]).default("auto")
    .describe("Chart requires numeric record data. Checklist requires a list of strings."),
  private: z.boolean().default(false).describe("Skip caching for sensitive requests."),
}).strict();

export type RenderInput = z.output<typeof inputSchema>;
type View = Exclude<RenderInput["view"], "auto">;
export type Presentation = {
  title: string;
  view: View;
  data: RenderInput["data"];
};

type Row = z.output<typeof record>;

const defaultTitles: Record<View, string> = {
  summary: "Overview", table: "Data table", chart: "Comparison",
  code: "Code", checklist: "Checklist",
};

function isRows(data: RenderInput["data"]): data is Row[] {
  // Validation rules out empty and mixed arrays.
  return Array.isArray(data) && typeof data[0] !== "string";
}

function chartable(data: RenderInput["data"]): boolean {
  return isRows(data) && data.some(row => Object.values(row).some(value => typeof value === "number"));
}

// Only infer a chart from shape when one consistent measure has a label.
function simpleSeries(rows: Row[]): boolean {
  if (rows.length < 2 || rows.length > 24) return false;
  const first = rows[0]!;
  const label = Object.keys(first).find(key => typeof first[key] === "string");
  const value = Object.keys(first).find(key => typeof first[key] === "number");
  if (!label || !value || /(?:^|[_ -])(?:id|zip|code)$/i.test(value)) return false;
  return rows.every(row => Object.keys(row).length === 2 &&
    typeof row[label] === "string" && typeof row[value] === "number");
}

function looksLikeCode(text: string): boolean {
  const trimmed = text.trimStart();
  if (/^SELECT\b[\s\S]*\bFROM\b/i.test(trimmed)) return true;
  return /^(?:\x60{3}|~~~|#!\/)/.test(trimmed) ||
    /^[ \t]*(?:export\s+)?(?:const|let|var)\s+\w+\s*=/m.test(text) ||
    /^[ \t]*(?:async\s+)?(?:function|def|func)\s+\w+\s*\(/m.test(text) ||
    /^[ \t]*(?:console\.log|print)\s*\(/m.test(text);
}

function infer(data: RenderInput["data"], intent = ""): View {
  if (/\b(?:summary|summari[sz]e|overview)\b/i.test(intent)) return "summary";
  if (/\b(?:table|spreadsheet|tabular)\b/i.test(intent)) return "table";
  if (/\b(?:chart|plot|graph|trends?|compare|comparison)\b/i.test(intent) && chartable(data)) return "chart";
  if (/\b(?:code|snippet|json)\b/i.test(intent)) return "code";
  if (/\brows\b/i.test(intent)) return "table";
  if (isRows(data)) return simpleSeries(data) ? "chart" : "table";
  if (Array.isArray(data)) return "checklist";
  if (typeof data === "string" && looksLikeCode(data)) return "code";
  return "summary";
}

export function render(input: RenderInput): Presentation {
  const { data } = input;
  const view = input.view === "auto" ? infer(data, input.intent) : input.view;
  if (view === "chart" && !chartable(data)) {
    throw new Error("Chart view requires rows with at least one numeric value.");
  }
  if (view === "checklist" && (!Array.isArray(data) || typeof data[0] !== "string")) {
    throw new Error("Checklist view requires a list of strings.");
  }
  return { title: input.title ?? defaultTitles[view], view, data };
}

function describeRow(row: Row): string {
  return Object.entries(row).map(([key, value]) => key + " = " + JSON.stringify(value)).join(" · ");
}

export function fallback({ view, title, data }: Presentation): string {
  let body: string;
  if (typeof data === "string") body = data;
  else if (view === "code") body = JSON.stringify(data, null, 2);
  else if (Array.isArray(data)) {
    const lines = data.slice(0, 20).map((item, i) => {
      if (typeof item !== "string") return (i + 1) + ". " + describeRow(item);
      return (view === "checklist" ? "- [ ] " : "- ") + item;
    });
    if (data.length > 20) lines.push("… " + (data.length - 20) + " more items");
    body = lines.join("\n");
  } else body = describeRow(data);
  const text = title + "\n" + body;
  if (text.length <= 4_000) return text;
  return text.slice(0, 3_980).replace(/[\uD800-\uDBFF]$/, "") + "\n… truncated";
}
