import { deepEqual, equal } from "node:assert/strict";
import { test } from "node:test";
import { add_reference, selected_lines } from "../src/features/docks/files/line-reference.ts";

test("range excludes the first character position of the following line", () => {
  deepEqual(selected_lines("a\r\nb\r\nc", "d\r\nnext\r\n"), { first: 3, last: 4 });
  deepEqual(selected_lines("", "x"), { first: 1, last: 1 });
  equal(selected_lines("a", " \n  "), null);
});

test("insertion keeps draft, escapes backtick runs and ignores repeated clicks", () => {
  const lines = { first: 4, last: 7 };
  const once = add_reference("Check", "src/a b.ts", lines);
  equal(once, "Check `src/a b.ts#L4-L7` ");
  equal(add_reference(once, "src/a b.ts", lines), once);
  equal(add_reference("x\n", "a`b", { first: 1, last: 1 }), "x\n``a`b#L1`` ");
});
