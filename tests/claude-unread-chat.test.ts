import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import { build, type Plugin } from "esbuild";
import type { AssistantMessage, Attachment, Chat, ChatMeta } from "../shared/chat.ts";
import type { ClaudeRuntime, ClaudeSessionRef } from "../electron/claude/runtime.ts";
import type { Launched } from "../electron/turn/run.ts";
import type { FakeQuery, FakeRuntime } from "./claude-turn-kit.ts";
import type * as Kit from "./claude-turn-kit.ts";
import type * as Frames from "./claude-frames.ts";
import { chat_dirs_in } from "./fixtures/legacy/harness.ts";

const stubs: Record<string, string> = {
  electron: "module.exports = { app: { getAppPath: () => process.cwd(), getPath: () => process.cwd() }, ipcMain: { handle() {}, on() {} }, BrowserWindow: { getAllWindows: () => [] } };",
  provider: "export const stream_model = async () => { throw new Error('the turn must run through Claude Code'); }; export const complete_model = stream_model;",
  title: "export const start_title = () => {};",
};

const chat_stubs: Plugin = {
  name: "chat-stubs",
  setup(builder) {
    builder.onResolve({ filter: /^electron$/ }, () => ({ path: "electron", namespace: "stub" }));
    builder.onResolve({ filter: /[\\/]model[\\/]provider\.ts$|^\.\/provider\.ts$/ }, () => ({ path: "provider", namespace: "stub" }));
    builder.onResolve({ filter: /[\\/]side[\\/]title\.ts$/ }, () => ({ path: "title", namespace: "stub" }));
    builder.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({ contents: stubs[args.path], loader: "js" }));
  },
};

const exports = [
  'export { compact_turn, launch_internal_turn, steer_turn, stop_turn } from "./electron/turn/run.ts";',
  'export { create_chat, flush_all_sync, get_chat, init_chats } from "./electron/chats/store.ts";',
  'export { claude_session_of } from "./electron/chats/claude-session.ts";',
  'export { set_storage_root } from "./electron/storage/paths.ts";',
  'export { init_media } from "./electron/media/files.ts";',
  'export { init_settings, update_settings } from "./electron/settings/store.ts";',
  'export { set_claude_runtime } from "./electron/claude/runtime.ts";',
  'export { fake_runtime, until } from "./tests/claude-turn-kit.ts";',
  'export { init, result, system, text_response, tool_response } from "./tests/claude-frames.ts";',
];

type Main = Pick<typeof Kit, "fake_runtime" | "until"> & Pick<typeof Frames, "init" | "result" | "system" | "text_response" | "tool_response"> & {
  compact_turn: (chat_id: string) => Promise<{ status: string }>;
  launch_internal_turn: (chat_id: string, origin: string, text: string, turn: { choice: { model: string; effort: string; pro: boolean }; mode: string }) => Promise<Launched | null>;
  steer_turn: (chat_id: string, text: string, attachments: Attachment[], steer_id: string) => Promise<string | null>;
  stop_turn: (chat_id: string) => void;
  create_chat: (project_path: string) => Promise<ChatMeta>;
  flush_all_sync: () => void;
  get_chat: (chat_id: string) => Promise<Chat | null>;
  init_chats: (options: unknown) => Promise<void>;
  claude_session_of: (chat_id: string) => Promise<ClaudeSessionRef | null>;
  set_storage_root: (root: string) => void;
  init_media: (dirs: unknown) => void;
  init_settings: (options: unknown) => Promise<void>;
  update_settings: (patch: Record<string, unknown>) => Promise<unknown>;
  set_claude_runtime: (runtime: ClaudeRuntime) => void;
};

const bundle_url = pathToFileURL(path.join(process.cwd(), "tests", "claude-unread-chat.bundle.js")).href;

const stopped_note = "[The user stopped the previous turn before it finished.]";

let main: Main;
let root = "";
let project = "";
let fake: FakeRuntime;

const load_chats = () =>
  main.init_chats({
    dirs: chat_dirs_in(root),
    legacy_root: path.join(root, "no-legacy"),
    events: { changed: () => {}, removed: () => {}, appended: () => {}, truncated: () => {}, questions: () => {} },
  });

const reload_chats = async () => {
  main.flush_all_sync();
  await load_chats();
};

before(async () => {
  const built = await build({
    stdin: { contents: exports.join("\n"), resolveDir: process.cwd(), loader: "ts" },
    bundle: true,
    platform: "node",
    format: "esm",
    write: false,
    plugins: [chat_stubs],
    external: ["@anthropic-ai/claude-agent-sdk"],
    define: { "import.meta.url": JSON.stringify(bundle_url) },
    banner: { js: `import { createRequire as bundle_require } from "node:module"; const require = bundle_require(${JSON.stringify(bundle_url)});` },
    logLevel: "silent",
  });
  main = await import("data:text/javascript;base64," + Buffer.from(built.outputFiles[0].contents).toString("base64"));
  root = await fs.mkdtemp(path.join(os.tmpdir(), "vx-tmp-claude-unread-"));
  project = path.join(root, "project");
  await fs.mkdir(project);
  await fs.writeFile(path.join(project, "a.txt"), "content of a\n");
  main.set_storage_root(root);
  const media = { attachments: path.join(root, "v2", "media", "attachments"), images: path.join(root, "v2", "media", "images") };
  await fs.mkdir(media.attachments, { recursive: true });
  await fs.mkdir(media.images, { recursive: true });
  main.init_media(media);
  await main.init_settings({
    files: { settings: path.join(root, "settings.json"), secrets: path.join(root, "secrets.json"), legacy_settings: path.join(root, "legacy.json") },
    codec: { available: () => true, encrypt: (plain: string) => plain, decrypt: (cipher: string) => cipher },
    on_change: () => undefined,
  });
  await main.update_settings({ suggest_next: false, claude_billing: "claude" });
  await load_chats();
  fake = main.fake_runtime();
  main.set_claude_runtime(fake.runtime);
});

after(async () => {
  main?.flush_all_sync();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

const send = async (chat_id: string, text: string): Promise<{ launched: Launched; query: FakeQuery; sent: string[] }> => {
  const opened = fake.queries.length;
  const launched = await main.launch_internal_turn(chat_id, "user", text, { choice: { model: "anthropic/claude-opus-5.5", effort: "", pro: false }, mode: "full" });
  assert.ok(launched);
  const query = await fake.opened(opened + 1);
  const content = (await query.next_push()).message.content;
  assert.ok(Array.isArray(content));
  return { launched, query, sent: content.flatMap((block) => (block.type === "text" ? [block.text] : [])) };
};

const answer = async (query: FakeQuery, launched: Launched, text: string) => {
  query.send(main.init("sess-chat"), ...main.text_response(`m-${launched.started.message_id}`, text), main.result());
  await launched.finished;
};

const message_of = async (chat_id: string, id: string): Promise<AssistantMessage> => {
  const message = (await main.get_chat(chat_id))?.messages.find((entry) => entry.id === id);
  assert.ok(message?.role === "assistant");
  return message;
};

test("a steer the stopped turn had only queued opens the next turn of the same session once", async () => {
  const { id } = await main.create_chat(project);
  const first = await send(id, "look at a.txt");
  first.query.send(main.init("sess-chat"), ...main.tool_response("m1", [{ id: "a", name: "read_file", input: { path: "a.txt" } }, { id: "b", name: "read_file", input: { path: "a.txt", offset: 1 } }]));
  await main.until(() => first.query.options.mcpServers !== undefined, "the server");
  await main.steer_turn(id, "NEVER touch the config folder", [], "steer-1");
  const read = await first.query.call("read_file", { path: "a.txt" }, "a");
  assert.match(read.text, /content of a/);
  assert.equal(first.query.pushed.length, 2);
  main.stop_turn(id);
  await first.launched.finished;
  assert.deepEqual((await message_of(id, first.launched.started.message_id)).steps.filter((step) => step.kind === "steer").length, 1);

  const second = await send(id, "go on");
  assert.equal(second.query.options.resume, "sess-chat");
  assert.equal(second.sent.filter((text) => text.includes("NEVER touch the config folder")).length, 1);
  assert.match(second.sent[0] ?? "", /NEVER touch the config folder$/);
  assert.deepEqual(second.sent.slice(1, 3), [stopped_note, "go on"]);
  await answer(second.query, second.launched, "done");

  const third = await send(id, "and now?");
  assert.equal(third.sent.some((text) => text.includes("NEVER touch the config folder")), false);
  await answer(third.query, third.launched, "done");
  assert.deepEqual(fake.deleted, []);
});

test("a chat stopped before Claude Code starts goes on in its session, and Compact now still works", async () => {
  const { id } = await main.create_chat(project);
  const first = await send(id, "build the parser");
  await answer(first.query, first.launched, "built");
  const early = await send(id, "with a tpyo");
  main.stop_turn(id);
  await early.launched.finished;
  assert.equal((await message_of(id, early.launched.started.message_id)).status, "stopped");

  const opened = fake.queries.length;
  const compacted = main.compact_turn(id);
  const query = await fake.opened(opened + 1);
  assert.equal(query.options.resume, "sess-chat");
  assert.equal((await query.next_push()).message.content, "/compact");
  query.send(main.init("sess-chat"), main.system("compact_boundary", { compact_metadata: { trigger: "manual", pre_tokens: 1000, post_tokens: 100 } }), main.result({ result: "", num_turns: 0 }));
  assert.deepEqual(await compacted, { status: "done" });

  const next = await send(id, "without a typo");
  assert.equal(next.query.options.resume, "sess-chat");
  assert.deepEqual(next.sent.slice(0, 3), ["with a tpyo", stopped_note, "without a typo"]);
  await answer(next.query, next.launched, "fine");
  assert.deepEqual(fake.deleted, []);
  assert.deepEqual(await main.claude_session_of(id), { session_id: "sess-chat", cwd: project, through_message_id: next.launched.started.message_id });
});

test("a queued steer and a message stopped early still open the next turn after the chat was read from disk again", async () => {
  const { id } = await main.create_chat(project);
  const first = await send(id, "look at a.txt");
  first.query.send(main.init("sess-chat"), ...main.tool_response("m1", [{ id: "a", name: "read_file", input: { path: "a.txt" } }, { id: "b", name: "read_file", input: { path: "a.txt", offset: 1 } }]));
  await main.until(() => first.query.options.mcpServers !== undefined, "the server");
  await main.steer_turn(id, "NEVER touch the config folder", [], "steer-2");
  await first.query.call("read_file", { path: "a.txt" }, "a");
  main.stop_turn(id);
  await first.launched.finished;
  await reload_chats();

  const second = await send(id, "with a tpyo");
  assert.equal(second.query.options.resume, "sess-chat");
  assert.equal(second.sent.filter((text) => text.includes("NEVER touch the config folder")).length, 1);
  await answer(second.query, second.launched, "done");
  const early = await send(id, "one more tpyo");
  main.stop_turn(id);
  await early.launched.finished;
  await reload_chats();

  const next = await send(id, "without a typo");
  assert.equal(next.query.options.resume, "sess-chat");
  assert.deepEqual(next.sent.slice(0, 3), ["one more tpyo", stopped_note, "without a typo"]);
  await answer(next.query, next.launched, "fine");
  assert.deepEqual(fake.deleted, []);
});

test("a stop right after sending keeps the session and the message for the next turn", async () => {
  const { id } = await main.create_chat(project);
  const first = await send(id, "build the parser");
  await answer(first.query, first.launched, "built");
  const opened = fake.queries.length;
  const early = await main.launch_internal_turn(id, "user", "with a tpyo", { choice: { model: "anthropic/claude-opus-5.5", effort: "", pro: false }, mode: "full" });
  assert.ok(early);
  main.stop_turn(id);
  await early.finished;
  assert.equal(fake.queries.length, opened);

  const next = await send(id, "without a typo");
  assert.equal(next.query.options.resume, "sess-chat");
  assert.deepEqual(next.sent.slice(0, 3), ["with a tpyo", stopped_note, "without a typo"]);
  await answer(next.query, next.launched, "fine");
  assert.deepEqual(fake.deleted, []);
});
