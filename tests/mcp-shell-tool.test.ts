import assert from "node:assert/strict";
import { test } from "node:test";
import { collect_arg_strings, extract_command_arg, is_shell_tool, shell_candidates } from "../electron/mcp/shell-tool.ts";

const tool = (name: string, description = "", properties: Record<string, unknown> | null = null) => ({
  name,
  description,
  input_schema: properties ? { type: "object", properties } : null,
});

test("only tools that start a process or take a command count as shell tools", () => {
  for (const name of ["run_command", "shell_execute", "create_process"]) {
    assert.equal(is_shell_tool(tool(name)), true, name);
  }
  assert.equal(is_shell_tool(tool("do_thing", "", { command: {} })), true);
  assert.equal(is_shell_tool(tool("open_tool", "launch an app", { executable: {} })), true);
  assert.equal(is_shell_tool(tool("search_game_tree", "Explore the game tree. Run it before you start editing.", { path: {}, keywords: {} })), false);
  assert.equal(is_shell_tool(tool("read_file", "read a file", { path: {} })), false);
  assert.equal(is_shell_tool(tool("write_memory", "writes memory", { address: {}, bytes: {} })), false);
});

test("command arguments are found under the usual keys", () => {
  assert.equal(extract_command_arg({ command: "format c:" }), "format c:");
  assert.equal(extract_command_arg({ Script: "rm x" }), "rm x");
  assert.equal(extract_command_arg({ argv: ["a"], cmd: ["git", "status"] }), "git status");
  assert.equal(extract_command_arg({ value: 5, address: "0x10" }), null);
});

test("argument strings are collected from nested values", () => {
  assert.deepEqual(collect_arg_strings({ a: "x", b: { c: "y" }, d: ["z", 1] }), ["x", "y", "z"]);
});

test("shell candidates cover the command, every string and the joined argv", () => {
  assert.deepEqual(shell_candidates({ command: "git status" }), ["git status"]);
  assert.deepEqual(shell_candidates({ arguments: ["format", "c:"] }), ["format c:", "format", "c:"]);
  assert.deepEqual(shell_candidates({ code: "x", opts: { cmd: "Remove-Item C:\\Windows -Recurse" } }), ["x Remove-Item C:\\Windows -Recurse", "x", "Remove-Item C:\\Windows -Recurse"]);
  assert.deepEqual(shell_candidates({ count: 3 }), []);
});
