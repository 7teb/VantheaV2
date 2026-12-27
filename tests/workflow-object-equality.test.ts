import assert from "node:assert/strict";
import { test } from "node:test";
import { check_schema, validate_result } from "../electron/workflows/schema.ts";

test("workflow const and enum compare nested object values independently of key order", () => {
  const expected = { summary: "ok", entries: [{ path: "one", count: 2 }, { path: "two", count: 0 }] };
  const schema = { type: "object", properties: { exact: { const: expected }, choice: { enum: [null, expected] } } };
  const value = { entries: [{ count: 2, path: "one" }, { count: 0, path: "two" }], summary: "ok" };
  assert.equal(check_schema(schema), null);
  assert.deepEqual(validate_result(schema, { exact: value, choice: value }), []);
  assert.equal(validate_result(schema, { exact: { ...value, entries: value.entries.toReversed() }, choice: { ...value, extra: true } }).length, 2);
  assert.equal(validate_result(schema, { exact: { ...value, summary: "wrong" }, choice: { entries: value.entries } }).length, 2);
});
