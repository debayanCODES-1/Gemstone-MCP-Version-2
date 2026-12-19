import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import { dataSchema, fallback, inputSchema, render } from "../src/render.js";

const series = [{ region: "East", latency: 12 }, { region: "West", latency: 8 }];
const show = (data: unknown, options: object = {}) => render(inputSchema.parse({ data, ...options }));

test("tool schema exposes JSON data shapes and defaults to automatic, non-private options", () => {
  const schema = z.toJSONSchema(inputSchema, { io: "input" });
  assert.deepEqual(schema.required, ["data"]);
  const data = schema.properties?.data;
  assert.ok(data && typeof data === "object" && data.anyOf?.length === 4);
  assert.deepEqual(inputSchema.parse({ data: "Hello" }), {
    data: "Hello", view: "auto", private: false,
  });
  assert.equal(inputSchema.omit({ data: true }).parse({ private: true }).private, true);
});

test("routes by shape while preserving labels, values and source order", () => {
  assert.equal(show("Release ready").view, "summary");
  assert.equal(show({ passed: true, failure: null }).view, "summary");
  assert.equal(show("const greeting = 'hello';").view, "code");
  assert.equal(show("SELECT\n name\nFROM products").view, "code");
  assert.equal(show(["Build", "Ship"]).view, "checklist");
  assert.deepEqual(show(series, { title: " Latency " }), {
    title: "Latency", view: "chart", data: series,
  });
  assert.equal(show([{ id: 1, name: "A" }, { id: 2, name: "B" }]).view, "table");
  assert.equal(show([{ day: "Mon", count: 2 }, { day: "Tue", price: 10 }]).view, "table");
});

test("explicit choices take priority, then intent, then shape", () => {
  assert.equal(show(series, { intent: "Inspect as a table" }).view, "table");
  const wide = series.map(row => ({ ...row, active: true }));
  assert.equal(show(wide).view, "table");
  assert.equal(show(wide, { intent: "Compare latency" }).view, "chart");
  assert.equal(show(wide, { intent: "Compare latency", view: "summary" }).view, "summary");
  assert.equal(show(["task"], { intent: "plot trends" }).view, "checklist");
  assert.throws(() => show([{ name: "A" }], { view: "chart" }), /numeric/);
  assert.throws(() => show(series, { view: "checklist" }), /list of strings/);
});

test("rejects invalid shapes, reserved keys, nonfinite numbers and excess data", () => {
  for (const bad of [
    "", [], {}, ["x", { y: 1 }], [{ x: [] }], { value: Infinity }, [{ value: NaN }],
    { prototype: "x" }, [{ constructor: "x" }], JSON.parse('{"__proto__":"x","ok":"yes"}'),
    "x".repeat(32_769), Array(501).fill("x"), Array(60).fill("a".repeat(2_000)),
    Array.from({ length: 33 }, (_, i) => ({ ["field" + i]: i })),
  ]) assert.equal(dataSchema.safeParse(bad).success, false);
  assert.equal(inputSchema.safeParse({ data: "valid", unexpected: 1 }).success, false);
});

test("text-only clients receive readable bounded results with explicit omission notices", () => {
  assert.match(fallback(show(series)), /region = "East".*latency = 12/);
  assert.match(fallback(show(["Deploy"])), /- \[ \] Deploy/);
  assert.match(fallback(show(Array(24).fill("Deploy"))), /4 more items/);
  const text = fallback(show("🎨".repeat(10_000)));
  assert.ok(text.length <= 4_000 && text.endsWith("truncated"));
  assert.doesNotMatch(text, /[\uD800-\uDBFF]\n/);
});
