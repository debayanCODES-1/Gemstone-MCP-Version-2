export const views = ["chart", "table", "summary", "checklist", "code"] as const;
export type View = (typeof views)[number];
export type Row = Record<string, unknown>;
export type Result = {
  view: View;
  title: string;
  data: unknown;
  meta: {
    cache: "hit" | "miss" | "shared" | "bypass";
    elapsedMs: number;
  };
};

export function isRow(value: unknown): value is Row {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function isResult(value: unknown): value is Result {
  return (
    isRow(value) &&
    typeof value.title === "string" &&
    views.some((view) => view === value.view) &&
    value.data !== undefined &&
    isRow(value.meta) &&
    ["hit", "miss", "shared", "bypass"].some((state) => state === (value.meta as Row).cache) &&
    Number.isFinite(value.meta.elapsedMs)
  );
}

export function text(value: unknown): string {
  if (value === undefined) return "—";
  return typeof value === "string" ? value : JSON.stringify(value);
}

export function field(row: Row, key: string): unknown {
  return Object.hasOwn(row, key) ? row[key] : undefined;
}

export function dataset(input: unknown) {
  const list = Array.isArray(input) ? input : [input];
  const rows: Row[] = list.map((item: unknown) => isRow(item) ? item : { Value: item });
  const keys = new Set<string>();
  const series = new Set<string>();
  let label: string | undefined;
  for (const row of rows) {
    for (const [key, value] of Object.entries(row)) {
      keys.add(key);
      if (Number.isFinite(value)) series.add(key);
      if (label === undefined && typeof value === "string") label = key;
    }
  }
  const columns = [...keys];
  const tasks = Array.isArray(input) && input.every((item) => typeof item === "string")
    ? input as string[] : [];
  return { rows, columns, metrics: [...series], label, tasks };
}

export type Dataset = ReturnType<typeof dataset>;

// Only used with the explicit demo flag. All figures, including timings, are examples.
export const samples: Record<View, Result> = {
  chart: {
    view: "chart",
    title: "API traffic",
    data: [
      [12480, 8170, 23], [14620, 9310, 17], [13950, 8700, 25], [18200, 12910, 12],
      [16400, 10730, 32], [21310, 15240, 22], [22800, 16100, 15], [18050, 14300, 37],
      [19400, 13700, 28], [25610, 19300, 13], [23430, 17690, 18], [27190, 21930, 10],
      [24820, 18500, 20], [29640, 24140, 12],
    ].map(([Requests, hits, Errors], i) => ({ Day: "Jun " + (i + 1), Requests, "Cache hits": hits, Errors })),
    meta: { cache: "hit", elapsedMs: 3.7 },
  },
  table: {
    view: "table",
    title: "Service performance",
    data: [
      { Service: "Search", Region: "Frankfurt", "Median (ms)": 32, Requests: 8142, Owner: "Discovery" },
      { Service: "Catalog", Region: "Tokyo", "Median (ms)": 51, Requests: 6340, Owner: "Commerce" },
      { Service: "Gateway", Region: "London", "Median (ms)": 19, Requests: 12050, Owner: "Platform" },
      { Service: "Analytics", Region: "Sydney", "Median (ms)": 68, Requests: 1245, Owner: "Data" },
      { Service: "Identity", Region: "Dublin", "Median (ms)": 27, Requests: 5680, Owner: "Platform" },
      { Service: "Payments", Region: "Mumbai", "Median (ms)": 74, Requests: 2630, Owner: "Commerce" },
    ],
    meta: { cache: "shared", elapsedMs: 14.8 },
  },
  summary: {
    view: "summary",
    title: "Release overview",
    data: {
      Release: "v2.4.0",
      Date: "June 14",
      Owner: "Platform team",
      Regions: "Europe, Asia Pacific",
      Impact: "Search requests now share a cache across workers in the same region.",
      "Next step": "Compare the median response time with the previous release.",
    },
    meta: { cache: "hit", elapsedMs: 4.3 },
  },
  checklist: {
    view: "checklist",
    title: "Launch checklist",
    data: [
      "Review the release notes",
      "Run the integration suite",
      "Verify the rollback procedure",
      "Deploy to the staging environment",
      "Confirm the dashboard is receiving metrics",
      "Schedule the production rollout",
    ],
    meta: { cache: "bypass", elapsedMs: 6.1 },
  },
  code: {
    view: "code",
    title: "Find slow requests",
    data: [
      "SELECT",
      "    route,",
      "    COUNT(*) AS requests,",
      "    AVG(duration_ms) AS average_ms",
      "FROM requests",
      "WHERE duration_ms > 250",
      "GROUP BY route",
      "ORDER BY average_ms DESC",
      "LIMIT 10;",
    ].join("\n"),
    meta: { cache: "miss", elapsedMs: 11.2 },
  },
};
