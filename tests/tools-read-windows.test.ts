import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import type { ToolStep, UserMessage } from "../shared/chat.ts";
import { file_changes } from "../shared/file-changes.ts";
import { append_message, create_chat, init_chats } from "../electron/chats/store.ts";
import { cap_text, result_cap_tokens } from "../electron/context/estimate.ts";
import { init_media, save_attachment } from "../electron/media/files.ts";
import { set_storage_root } from "../electron/storage/paths.ts";
import { read_attachment_tool } from "../electron/tools/attachments/index.ts";
import { fs_tools } from "../electron/tools/fs/index.ts";
import type { ToolContext, ToolResult } from "../electron/tools/types.ts";
import { review_stub } from "./review-stub.ts";
import { tool_model } from "./tool-model.ts";

let root = "";
let project = "";

before(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "vx-tools-windows-"));
  project = path.join(root, "project");
  const dirs = { attachments: path.join(root, "attachments"), images: path.join(root, "images") };
  for (const dir of [project, dirs.attachments, dirs.images]) {
    await fs.mkdir(dir, { recursive: true });
  }
  set_storage_root(path.join(root, "storage"));
  init_media(dirs);
  await init_chats({
    dirs: { index_file: path.join(root, "index.json"), data_dir: path.join(root, "data"), search_dir: path.join(root, "search") },
    legacy_root: path.join(root, "legacy"),
    events: { changed: () => undefined, removed: () => undefined, appended: () => undefined, truncated: () => undefined, questions: () => undefined },
  });
});

after(async () => {
  await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

const context = (chat_id: string): ToolContext => ({
  chat_id,
  turn_id: "turn-windows",
  call_id: "call",
  project_root: project,
  user_request: "read it",
  mode: "auto",
  profile: "main",
  model: tool_model,
  image_fit: [],
  settings: {} as ToolContext["settings"],
  signal: new AbortController().signal,
  progress: () => undefined,
  approve: async () => {
    throw new Error("no approval expected");
  },
  side_model: async () => "",
  review: review_stub(),
  message_main: null, send_peer: null, context: () => ({ used: 0, limit: 0, compact_at: null }), request: () => ({ messages: [], tools: [] }),
});

const read_attached = async (text: string, args: Record<string, unknown> = {}): Promise<ToolResult> => {
  const chat = await create_chat(project);
  const attachment = await save_attachment({ name: "log.txt", mime: "text/plain", bytes: new TextEncoder().encode(text) });
  const message: UserMessage = { id: "user-1", role: "user", text: "read it", origin: "user", attachments: [attachment], created_at: new Date().toISOString() };
  await append_message(chat.id, message);
  return read_attachment_tool.execute(context(chat.id), { handle: attachment.id, ...args });
};

const run = (name: string, args: Record<string, unknown>): Promise<ToolResult> => {
  const tool = fs_tools.find((entry) => entry.spec.name === name);
  assert.ok(tool, name);
  return tool.execute(context("chat-windows"), args);
};

const assert_delivered = (result: ToolResult, lines: string[], first = 1) => {
  assert.equal(cap_text(result.text, result_cap_tokens), result.text);
  assert.ok(result.view?.kind === "read");
  const numbers = [...result.text.matchAll(/^(\d+): (.*)$/gm)].map((match) => [Number(match[1]), match[2]]);
  assert.deepEqual(numbers, lines.slice(first - 1, result.view.end_line).map((line, index) => [first + index, line]));
  return result.view.end_line;
};

const wide_lines = Array.from({ length: 60 }, (_, index) => `${"漢".repeat(797)}${index % 10}`);

test("an attachment window names exactly the lines it delivers and goes on where it stopped", async () => {
  const first = await read_attached(wide_lines.join("\n"));
  const end = assert_delivered(first, wide_lines);
  assert.ok(end > 20 && end < 60);
  assert.ok(first.text.endsWith(`[lines 1-${end} of 60; read on with start_line ${end + 1}]`));
  assert_delivered(await read_attached(wide_lines.join("\n"), { start_line: end + 1 }), wide_lines, end + 1);
});

test("an attachment line that is too long for one window is cut and the next line stays reachable", async () => {
  for (const long of ["x".repeat(150000), "漢".repeat(60000)]) {
    const result = await read_attached(`${long}\nsecond\nthird`);
    assert.equal(cap_text(result.text, result_cap_tokens), result.text);
    assert.match(result.text, /\.\.\.\[line truncated\]\n\n\[lines 1-1 of 3; read on with start_line 2\]$/);
    assert.equal(result.view?.kind === "read" && result.view.truncated, true);
  }
});

test("reading an attachment past its last line fails and names its length", async () => {
  const result = await read_attached("only line", { start_line: 100 });
  assert.equal(result.status, "failed");
  assert.match(result.text, /start_line 100 is past the end of "log\.txt", which has 1 lines/);
  assert.equal((await read_attached("only line", { start_line: 1 })).status, "done");
});

test("a file window names exactly the lines it delivers", async () => {
  const lines = Array.from({ length: 26 }, () => "漢".repeat(798));
  await fs.writeFile(path.join(project, "wide.txt"), `${lines.join("\n")}\n`);
  const first = await run("read_file", { path: "wide.txt" });
  const end = assert_delivered(first, lines);
  assert.ok(end > 20 && end < 26);
  assert.match(first.text, new RegExp(`Continue with start_line ${end + 1},`));
});

const as_step = (name: string, result: ToolResult): ToolStep => ({ kind: "tool", name, status: result.status, view: result.view }) as unknown as ToolStep;

test("a write that changes nothing is no file change, an empty new file is one", async () => {
  await fs.writeFile(path.join(project, "same.txt"), "one two\n");
  const written = await run("write_file", { path: "same.txt", content: "one two\n" });
  assert.equal(written.status, "done");
  assert.deepEqual(file_changes([as_step("write_file", written)]), []);
  const replaced = await run("replace_in_file", { path: "same.txt", old_string: "one  two", new_string: "one two" });
  assert.equal(replaced.status, "done");
  assert.match(replaced.text, /nothing was written/);
  assert.deepEqual(file_changes([as_step("replace_in_file", replaced)]), []);
  const created = await run("write_file", { path: "empty.txt", content: "" });
  assert.deepEqual(file_changes([as_step("write_file", created)]), [{ path: "empty.txt", added: 0, removed: 0, created: true }]);
});
