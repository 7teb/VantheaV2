import assert from "node:assert/strict";
import { test } from "node:test";
import { context_rows, share_text } from "../src/features/composer/context-rows.ts";

test("the context details list the parts from messages to free, old measurements without a split show one used row", () => {
  assert.deepEqual(context_rows({ used: 52_000, limit: 200_000, parts: { system: 10_000, tools: 1_000, messages: 41_000 } }), [
    { part: "messages", tokens: 41_000 },
    { part: "tools", tokens: 1_000 },
    { part: "system", tokens: 10_000 },
    { part: "free", tokens: 148_000 },
  ]);
  assert.deepEqual(context_rows({ used: 30_000, limit: 100_000 }), [
    { part: "used", tokens: 30_000 },
    { part: "free", tokens: 70_000 },
  ]);
  assert.equal(context_rows({ used: 150_000, limit: 100_000 }).at(-1)?.tokens, 0);
});

test("shares under ten percent keep one decimal", () => {
  assert.equal(share_text(1_200, 100_000), "1.2%");
  assert.equal(share_text(0, 100_000), "0%");
  assert.equal(share_text(52_000, 200_000), "26%");
});
