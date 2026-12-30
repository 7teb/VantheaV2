import assert from "node:assert/strict";
import { test } from "node:test";
import { apply_replacement } from "../electron/project/replace.ts";
import { ToolFailureError } from "../electron/tools/types.ts";

const replaced = (original: string, old_string: string, new_string: string, expected = 1) =>
  apply_replacement(original, old_string, new_string, expected, "f.ts").updated;

const guarded = "if (ready) {\r\n    first();\r\n    second();\r\n}\r\nafter();\r\n";

test("an indented LF snippet keeps the lines around it in a CRLF file", () => {
  assert.equal(replaced(guarded, "    first();\n", "    changed();\n"), "if (ready) {\r\n    changed();\r\n    second();\r\n}\r\nafter();\r\n");
  assert.equal(replaced(guarded, "    first();\n    second();", "    only();"), "if (ready) {\r\n    only();\r\n}\r\nafter();\r\n");
  assert.equal(replaced(guarded, "    second();\n}\n", "    second();\n    third();\n}\n"), "if (ready) {\r\n    first();\r\n    second();\r\n    third();\r\n}\r\nafter();\r\n");
});

test("a snippet that starts with a line break keeps CRLF pairs whole", () => {
  assert.equal(replaced(guarded, "\n    first();", ""), "if (ready) {\r\n    second();\r\n}\r\nafter();\r\n");
  assert.equal(replaced(guarded, "\n    first();", "\n    a();\n    b();"), "if (ready) {\r\n    a();\r\n    b();\r\n    second();\r\n}\r\nafter();\r\n");
});

test("a snippet with other indentation leaves the neighbouring lines alone", () => {
  const tabs = "function f() {\n\tone();\n\n\ttwo();\n\tthree();\n}\n";
  assert.equal(replaced(tabs, "    two();\n", "\tchanged();\n"), "function f() {\n\tone();\n\n\tchanged();\n\tthree();\n}\n");
  assert.equal(replaced(tabs, "    two();", "\tchanged();"), "function f() {\n\tone();\n\n\tchanged();\n\tthree();\n}\n");
  assert.equal(replaced("start();\ncall();\nend();\n", "  call();", "changed();"), "start();\nchanged();\nend();\n");
  assert.equal(replaced("one();   \n  two();\n", "one();\n", "changed();\n"), "changed();\n  two();\n");
  assert.equal(replaced("a();\n\tb();\n", "a();\n  ", "c();\n\t"), "c();\n\tb();\n");
});

test("an indented snippet does not match in the middle of a word", () => {
  assert.throws(() => replaced("recall();\n", "  call();", "x();"), /not found/);
});

test("replacements in a file with mixed line endings keep the ending of each line", () => {
  const mixed = "a();\r\n  b();\n  c();\r\nd();\n";
  assert.equal(replaced(mixed, "  b();\n  c();\n", "  x();\n  y();\n"), "a();\r\n  x();\n  y();\r\nd();\n");
  assert.equal(replaced(mixed, "a();\n  b();\n", "z();\n  b();\n"), "z();\r\n  b();\n  c();\r\nd();\n");
  assert.equal(replaced(mixed, "  b();", "  b();\n  e();"), "a();\r\n  b();\n  e();\n  c();\r\nd();\n");
  assert.equal(replaced(mixed, "a();", "a();\nz();"), "a();\r\nz();\r\n  b();\n  c();\r\nd();\n");
});

test("replacing every occurrence keeps each neighbour, whatever its line ending", () => {
  const repeated = "x\r\n  log();\r\n  keep();\r\n  log();\n  last();\r\n";
  assert.equal(replaced(repeated, "  log();\n", "  trace();\n", 2), "x\r\n  trace();\r\n  keep();\r\n  trace();\n  last();\r\n");
  assert.throws(() => replaced(repeated, "  log();\n", "  trace();\n"), /occurs 2 times but expected_replacements is 1/);
  assert.equal(replaced("\tlog();\n\tlog();\nend\n", "  log();\n", "  trace();\n", 2), "  trace();\n  trace();\nend\n");
});

test("text that names its line endings is replaced as written", () => {
  assert.equal(replaced("a\r\nb\r\n", "a\r\nb", "a\nb"), "a\nb\r\n");
  assert.equal(replaced("a\nb\n", "a\r\nb", "c\r\nd"), "c\nd\n");
  assert.equal(replaced("cost\r\nend\r\n", "cost\n", "$& $1\n"), "$& $1\r\nend\r\n");
});

test("a block of thousands of lines is replaced when it occurs exactly, in LF and CRLF files", () => {
  const block = `${"    0x00, 0x01,\n".repeat(20_000)}    0xff,\n`;
  const file = `const table = [\n${block}];\nexport { table };\n`;
  assert.equal(replaced(file, block, ""), "const table = [\n];\nexport { table };\n");
  const crlf = file.replaceAll("\n", "\r\n");
  assert.equal(replaced(crlf, block, "    0x02,\n    0x03,\n"), "const table = [\r\n    0x02,\r\n    0x03,\r\n];\r\nexport { table };\r\n");
  assert.throws(() => replaced(`${file}${file}`, block, ""), /occurs 2 times but expected_replacements is 1/);
});

test("a block of thousands of lines that does not occur says what to do instead of repeating the text", () => {
  const block = "    0x00, 0x01,\n".repeat(5_000);
  assert.throws(
    () => replaced(`const table = [\n${block}];\n`, `${block}    0xff,\n`, ""),
    (error: Error) => error instanceof ToolFailureError && error.failure.kind === "replace_not_found" && /read_file/.test(error.message) && error.message.length < 1000,
  );
});
