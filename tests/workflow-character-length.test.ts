import assert from "node:assert/strict";
import { test } from "node:test";
import { check_schema, validate_result } from "../electron/workflows/schema.ts";

test("workflow string constraints count Unicode code points including supplementary characters", () => {
  const schema = { type: "object", properties: { one: { maxLength: 1 }, two: { minLength: 2 } } };
  assert.equal(check_schema(schema), null);
  assert.deepEqual(validate_result(schema, { one: "🚀", two: "🚀" }), ["/two must have at least 2 characters"]);
  assert.deepEqual(validate_result(schema, { one: "🚀a", two: "e\u0301" }), ["/one must have at most 1 characters"]);
  assert.deepEqual(validate_result(schema, { one: "a", two: "🚀a" }), []);
});
