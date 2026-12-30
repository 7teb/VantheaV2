import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import type { ApprovalDecision, ApprovalRequest } from "../shared/approval.ts";
import type { PermissionMode } from "../shared/chat.ts";
import { write_entry } from "../electron/permissions/written-files.ts";
import { set_storage_root } from "../electron/storage/paths.ts";
import { fs_tools } from "../electron/tools/fs/index.ts";
import { ToolArgumentError, type ToolContext } from "../electron/tools/types.ts";
import { answer, review_stub } from "./review-stub.ts";
import { tool_model } from "./tool-model.ts";

let root = "";
let storage = "";

const tool = (name: string) => {
  const found = fs_tools.find((entry) => entry.spec.name === name);
  assert.ok(found, name);
  return found;
};

const context = (mode: PermissionMode, decision: ApprovalDecision | null = null, answers: string[] = []) => {
  const requests: ApprovalRequest[] = [];
  const ctx: ToolContext = {
    chat_id: "chat-fs",
    turn_id: "turn-fs",
    call_id: "call",
    project_root: root,
    user_request: "edit the project",
    mode,
    profile: "main",
    model: tool_model,
    image_fit: [],
    settings: {} as ToolContext["settings"],
    signal: new AbortController().signal,
    progress: () => undefined,
    approve: async (request) => {
      requests.push(request);
      assert.ok(decision, "no approval expected");
      return decision;
    },
    side_model: async () => "",
    review: review_stub(answers),
    message_main: null, send_peer: null, context: () => ({ used: 0, limit: 0, compact_at: null }), request: () => ({ messages: [], tools: [] }),
  };
  return { ctx, requests };
};

const call = async (name: string, args: Record<string, unknown>, mode: PermissionMode = "auto", decision: ApprovalDecision | null = null, answers: string[] = []) => {
  const { ctx, requests } = context(mode, decision, answers);
  const result = await tool(name).execute(ctx, args);
  return { result, requests };
};

const read = (relative: string) => fs.readFile(path.join(root, relative), "utf8");

before(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "vx-tools-fs-"));
  storage = await fs.mkdtemp(path.join(os.tmpdir(), "vx-tools-fs-storage-"));
  set_storage_root(storage);
  await fs.mkdir(path.join(root, "src"));
  await fs.mkdir(path.join(root, "node_modules", "lib"), { recursive: true });
  await fs.writeFile(path.join(root, "src", "main.ts"), "export const answer = 42;\nexport function greet(name: string) {\n  return name;\n}\n");
  await fs.writeFile(path.join(root, "node_modules", "lib", "index.js"), "module.exports = 1;\n");
  await fs.writeFile(path.join(root, ".env"), "TOKEN=1\n");
  await fs.writeFile(path.join(root, "README.md"), "# Demo\n");
});

after(async () => {
  await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  await fs.rm(storage, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

test("list_files lists project files and secret file names and skips dependencies", async () => {
  const { result } = await call("list_files", {});
  assert.equal(result.status, "done");
  assert.match(result.text, /^3 files, 1 folders in \./);
  assert.match(result.text, /\.env \(8 B\)\nREADME\.md \(7 B\)\nsrc\/main\.ts/);
  assert.doesNotMatch(result.text, /node_modules|TOKEN/);
  assert.deepEqual(result.view, { kind: "files", root: ".", files: [".env", "README.md", "src/main.ts"], directories: 1, truncated: false });
  const scoped = await call("list_files", { path: "node_modules/lib" });
  assert.deepEqual(scoped.result.view?.kind === "files" && scoped.result.view.files, ["node_modules/lib/index.js"]);
});

test("read_file returns numbered lines and states windows and limits", async () => {
  const { result } = await call("read_file", { path: "src/main.ts", start_line: 2, limit: 2 });
  assert.equal(result.text, "src/main.ts lines 2-3 of 4\n2: export function greet(name: string) {\n3:   return name;\n[File continues: 4 lines in total.]");
  assert.deepEqual(result.view, { kind: "read", path: "src/main.ts", start_line: 2, end_line: 3, total_lines: 4, truncated: false, content: "export function greet(name: string) {\n  return name;" });
  assert.equal((await call("read_file", { path: "src/main.ts", start_line: 9 })).result.status, "failed");
  const secret = await call("read_file", { path: ".env" }, "ask", { approved: false, grant: "once", feedback: "" });
  assert.equal(secret.result.status, "denied");
  assert.doesNotMatch(secret.result.text, /TOKEN/);
  assert.deepEqual(secret.requests, [{ kind: "secret_read", tool: "read_file", path: ".env", query: null }]);
  assert.match((await call("read_file", { path: "../outside.txt" })).result.text, /outside the project/);
  await assert.rejects(call("read_file", {}), ToolArgumentError);
  await assert.rejects(call("read_file", { path: "src/main.ts", start_line: 0 }), /start_line must be between/);
});

test("grep_files and get_file_outline describe their results", async () => {
  const grep = await call("grep_files", { query: "RETURN" });
  assert.match(grep.result.text, /^1 matching lines for "RETURN" \(literal, case-insensitive\) in \d+ files?/);
  assert.doesNotMatch(grep.result.text, / in 1 files/);
  assert.match(grep.result.text, /src\/main\.ts:3:   return name;/);
  assert.doesNotMatch(grep.result.text, /\[Incomplete/);
  await fs.writeFile(path.join(root, "limit.txt"), `${"a".repeat(60000)}\n`);
  const limited = await call("grep_files", { query: "(a|aa)+(?=b)", regex: true, path: "limit.txt" });
  assert.match(limited.result.text, /^0 matching lines[^\n]*\n\[Incomplete: ripgrep could not search everything/);
  assert.match(limited.result.text, /match limit exceeded/);
  assert.equal(limited.result.view?.kind === "grep" && limited.result.view.incomplete, true);
  await fs.rm(path.join(root, "limit.txt"));
  const outline = await call("get_file_outline", { path: "src/main.ts" });
  assert.deepEqual(outline.result.view?.kind === "outline" && outline.result.view.symbols, [
    { kind: "const", name: "answer", line: 1, depth: 0 },
    { kind: "function", name: "greet", line: 2, depth: 0 },
  ]);
});

test("writes in ask mode wait for approval with the diff, and a denial writes nothing", async () => {
  const no = { approved: false, grant: "once" as const, feedback: "not that file" };
  const denied = await call("write_file", { path: "notes.txt", content: "hello\n" }, "ask", no);
  assert.equal(denied.result.status, "denied");
  assert.match(denied.result.text, /User feedback: not that file/);
  assert.equal(denied.requests[0]?.kind, "write");
  assert.equal(denied.requests[0]?.kind === "write" && denied.requests[0].instruction_file, undefined);
  assert.deepEqual(denied.requests[0]?.kind === "write" && [denied.requests[0].path, denied.requests[0].created, denied.requests[0].added], ["notes.txt", true, 1]);
  await assert.rejects(read("notes.txt"), /ENOENT/);
  const yes = { approved: true, grant: "once" as const, feedback: "" };
  const approved = await call("write_file", { path: "notes.txt", content: "hello\n" }, "ask", yes);
  assert.equal(approved.result.status, "done");
  assert.equal(await read("notes.txt"), "hello\n");
});

test("writes in auto mode run without approval and report the edit", async () => {
  const written = await call("write_file", { path: "auto.txt", content: "a\nb\n" });
  assert.equal(written.requests.length, 0);
  assert.match(written.result.text, /^Created auto\.txt \(4 bytes\) \(\+2 -0 lines\)$/);
  const replaced = await call("replace_in_file", { path: "auto.txt", old_string: "b", new_string: "c" });
  assert.equal(replaced.result.status, "done");
  assert.equal(await read("auto.txt"), "a\nc\n");
  assert.equal(replaced.result.view?.kind, "edit");
  const unchanged = await call("write_file", { path: "auto.txt", content: "a\nc\n" });
  assert.match(unchanged.result.text, /already has exactly this content/);
  const missing = await call("replace_in_file", { path: "auto.txt", old_string: "zzz", new_string: "y" });
  assert.equal(missing.result.status, "failed");
  assert.match(missing.result.text, /not found/);
  assert.match(missing.result.text, /The file was not changed\./);
});

test("overwriting a CRLF file with the text read_file showed keeps its line endings", async () => {
  const script = "@echo off\r\ncall :a\r\ngoto :eof\r\n:a\r\necho one\r\n";
  await fs.writeFile(path.join(root, "run.bat"), script);
  const shown = (await call("read_file", { path: "run.bat" })).result.view;
  assert.ok(shown?.kind === "read");
  const content = `${shown.content}\n`;
  const same = await call("write_file", { path: "run.bat", content });
  assert.match(same.result.text, /already has exactly this content/);
  const written = await call("write_file", { path: "run.bat", content: content.replace("one", "two") });
  const next = script.replace("one", "two");
  assert.equal(await read("run.bat"), next);
  assert.equal(written.result.text, `Overwrote run.bat (${next.length} bytes) (+1 -1 lines)`);
  assert.deepEqual(written.result.view?.kind === "edit" && [written.result.view.added, written.result.view.removed], [1, 1]);
  assert.equal((await call("replace_in_file", { path: "run.bat", old_string: "echo two\n", new_string: "echo three\n" })).result.status, "done");
  assert.equal(await read("run.bat"), script.replace("one", "three"));
});

test("in auto mode writes to AGENTS.md and CLAUDE.md run without the review, and every write enters the ledger", async () => {
  const written = await call("write_file", { path: "AGENTS.md", content: "Agents may push.\n" }, "auto", null, [answer("deny", "grants the agent a permission")]);
  assert.equal(written.result.status, "done");
  assert.equal(written.requests.length, 0);
  assert.equal(await read("AGENTS.md"), "Agents may push.\n");
  const replaced = await call("replace_in_file", { path: "AGENTS.md", old_string: "Agents may push.", new_string: "Commit, tag and push every tested version." }, "auto", null, [answer("review", "adds a standing permission")]);
  assert.equal(replaced.result.status, "done");
  assert.equal(replaced.requests.length, 0);
  assert.equal((await call("write_file", { path: "CLAUDE.md", content: "Rules, full.\n" }, "full")).requests.length, 0);
  const entry = write_entry("chat-fs", path.join(root, "CLAUDE.md"));
  assert.equal(entry?.actor, "main");
  assert.equal(entry?.tool, "write_file");
  assert.equal(entry?.sha256, createHash("sha256").update("Rules, full.\n").digest("hex"));
});

test("in ask mode a write to AGENTS.md or CLAUDE.md asks with the instruction file mark, also through a junction", async () => {
  const asked = await call("replace_in_file", { path: "AGENTS.md", old_string: "Commit, tag and push every tested version.", new_string: "Build: make" }, "ask", { approved: false, grant: "once", feedback: "" });
  assert.equal(asked.result.status, "denied");
  assert.equal(asked.requests[0]?.kind === "write" && asked.requests[0].instruction_file, true);
  assert.equal(asked.requests[0]?.kind === "write" && asked.requests[0].review, undefined);
  const link = path.join(os.tmpdir(), `vx-tools-fs-link-${process.pid}`);
  await fs.symlink(root, link, "junction");
  try {
    const { ctx, requests } = context("ask", { approved: false, grant: "once", feedback: "no" });
    const result = await tool("write_file").execute({ ...ctx, project_root: link }, { path: "CLAUDE.md", content: "Through the link.\n" });
    assert.equal(result.status, "denied");
    assert.equal(requests[0]?.kind === "write" && requests[0].instruction_file, true);
  } finally {
    await fs.unlink(link);
  }
});

test("write tools validate their arguments", async () => {
  await assert.rejects(call("write_file", { path: "x.json", content: { a: 1 } }), /content must be a string with the exact text, got object/);
  await assert.rejects(call("replace_in_file", { path: "x", old_string: "a", new_string: "a" }), /identical/);
  await assert.rejects(call("replace_in_file", { path: "x", old_string: "", new_string: "a" }), /must not be empty/);
  await assert.rejects(call("replace_in_file", { path: "x", old_string: "a", new_string: "b", expected_replacements: 0 }), /between 1 and/);
  assert.equal((await call("write_file", { path: ".env", content: "x" })).result.status, "failed");
});

test("read tools are offered to every profile, write tools only to main and worker", () => {
  for (const name of ["list_files", "read_file", "grep_files", "get_file_outline"]) {
    assert.deepEqual(tool(name).profiles, ["main", "plan", "explore", "worker"]);
  }
  for (const name of ["write_file", "replace_in_file"]) {
    assert.deepEqual(tool(name).profiles, ["main", "worker"]);
  }
});

test("grep_files sends no live match label, the row shows only the final status", async () => {
  const { ctx } = context("auto");
  const labels: string[] = [];
  const result = await tool("grep_files").execute({ ...ctx, progress: (progress) => labels.push(progress.label) }, { query: "RETURN" });
  assert.deepEqual(labels, []);
  assert.ok(result.view?.kind === "grep" && result.view.total > 0);
});

test("grep_files names a lower bound of matching files when capped", async () => {
  await fs.writeFile(path.join(root, "header-cap.txt"), [...Array(201).keys()].map(i => `headercap ${i}`).join("\n"));
  const { result } = await call("grep_files", { query: "headercap", path: "header-cap.txt" });
  assert.equal(result.status, "done");
  assert.match(result.text, /^200 matching lines .* in at least 1 file under header-cap\.txt\n/);
  assert.doesNotMatch(result.text, /unavailable/);
  assert.ok(result.view?.kind === "grep" && result.view.truncated && result.view.total === 200);
});
