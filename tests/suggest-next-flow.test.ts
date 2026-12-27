import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import { build, type Plugin } from "esbuild";
import type { AssistantMessage, ChatMeta } from "../shared/chat.ts";
import { assistant_message, chat_dirs_in, make_root, user_message } from "./fixtures/legacy/harness.ts";
import { claude_harness } from "./claude-turn-kit.ts";
import { model } from "./model-stream-harness.ts";

const electron_stub: Plugin = {
  name: "suggest-stubs",
  setup(builder) {
    builder.onResolve({ filter: /^electron$/ }, () => ({ path: "electron", namespace: "stub" }));
    builder.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
      contents: "export const app = { getAppPath: () => process.cwd(), getPath: () => process.cwd() }; export const ipcMain = { handle() {}, on() {} }; export const Menu = {}; export const BrowserWindow = class {}; export const shell = {}; export const nativeImage = {};",
      loader: "js",
    }));
  },
};

let main: any;
let root = "";
const shown: { chat_id: string; message_id: string; text: string }[] = [];

const boot = () =>
  main.init_chats({
    dirs: chat_dirs_in(root),
    legacy_root: path.join(root, "no-legacy"),
    events: {
      changed: (meta: ChatMeta) => {
        if (meta.suggestion) shown.push({ chat_id: meta.id, ...meta.suggestion });
      },
      removed: () => {},
      appended: () => {},
      truncated: () => {},
      questions: () => {},
    },
  });

before(async () => {
  const built = await build({
    stdin: {
      contents: [
        'export { cancel_suggestion, drop_suggestion, suggest_next_message } from "./electron/suggest/index.ts";',
        'export { append_message, chat_meta, create_chat, flush_all_sync, fork_chat, init_chats } from "./electron/chats/store.ts";',
        'export { init_settings, update_settings } from "./electron/settings/store.ts";',
        'export { set_storage_root } from "./electron/storage/paths.ts";',
        'export { release_chat, reserve_chat } from "./electron/turn/active.ts";',
      ].join("\n"),
      resolveDir: process.cwd(),
      loader: "ts",
    },
    bundle: true,
    platform: "node",
    format: "esm",
    write: false,
    plugins: [electron_stub],
    external: ["@anthropic-ai/claude-agent-sdk", "node-pty"],
    banner: { js: `import { createRequire as make_require } from "node:module"; const require = make_require(${JSON.stringify(path.resolve("package.json"))});` },
    logLevel: "silent",
  });
  root = await make_root("vx-suggest-");
  const file = path.resolve("node_modules", ".cache", `suggest-next-${process.pid}.mjs`);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, built.outputFiles[0].contents);
  main = await import(`file:///${file.replaceAll("\\", "/")}`);
  await fs.rm(file);
  main.set_storage_root(root);
  await main.init_settings({
    files: { settings: path.join(root, "settings.json"), secrets: path.join(root, "secrets.json"), legacy_settings: path.join(root, "no-legacy.json") },
    codec: { available: () => false, encrypt: () => "", decrypt: () => "" },
    on_change: () => undefined,
  });
  await boot();
});

after(async () => {
  main?.flush_all_sync();
  await fs.rm(root, { recursive: true, force: true });
});

const finished_turn = async (status: AssistantMessage["status"], answer: () => Promise<string>) => {
  const chat = await main.create_chat("");
  await main.append_message(chat.id, user_message("u1", "review it"));
  await main.append_message(chat.id, assistant_message("a1", "two bugs", status));
  let asked = 0;
  const { session, input } = claude_harness([], {
    chat_id: chat.id,
    message_id: "a1",
    model,
    stream: (async () => {
      asked += 1;
      return { status: "done", content: await answer(), reasoning: "", reasoning_details: [], tool_calls: [], finish_reason: "stop", usage: null };
    }) as never,
  });
  return { chat_id: chat.id as string, asked: () => asked, turn: { session, api_messages: input.api_messages, claude: false } };
};

const texts_of = (chat_id: string) => shown.filter((entry) => entry.chat_id === chat_id).map((entry) => entry.text);

test("a finished turn offers the model's next message for its answer", async () => {
  const { chat_id, turn } = await finished_turn("done", async () => "Fix both bugs.");
  await main.suggest_next_message(turn);
  assert.deepEqual(shown.filter((entry) => entry.chat_id === chat_id), [{ chat_id, message_id: "a1", text: "Fix both bugs." }]);
});

test("stopped, failed and interrupted turns, a chat already running again and the switched off setting ask nothing", async () => {
  for (const status of ["stopped", "failed", "interrupted"] as const) {
    const { asked, turn } = await finished_turn(status, async () => "Go on.");
    await main.suggest_next_message(turn);
    assert.equal(asked(), 0, status);
  }
  const busy = await finished_turn("done", async () => "Go on.");
  main.reserve_chat(busy.chat_id);
  await main.suggest_next_message(busy.turn);
  main.release_chat(busy.chat_id);
  assert.equal(busy.asked(), 0);
  await main.update_settings({ suggest_next: false });
  const off = await finished_turn("done", async () => "Go on.");
  await main.suggest_next_message(off.turn);
  await main.update_settings({ suggest_next: true });
  assert.equal(off.asked(), 0);
});

test("a suggestion that arrives after the user moved on is dropped", async () => {
  const cancelled = await finished_turn("done", async () => {
    main.cancel_suggestion(cancelled.chat_id);
    return "Too late.";
  });
  await main.suggest_next_message(cancelled.turn);
  assert.deepEqual(texts_of(cancelled.chat_id), []);
  const answered = await finished_turn("done", async () => {
    await main.append_message(answered.chat_id, user_message("u2", "something else"));
    return "Too late.";
  });
  await main.suggest_next_message(answered.turn);
  assert.deepEqual(texts_of(answered.chat_id), []);
});

test("a suggestion survives a restart until it is used up, and a fork does not take it over", async () => {
  const { chat_id, turn } = await finished_turn("done", async () => "Fix both bugs.");
  await main.suggest_next_message(turn);
  const suggestion = { message_id: "a1", text: "Fix both bugs." };
  main.flush_all_sync();
  await boot();
  assert.deepEqual(main.chat_meta(chat_id).suggestion, suggestion);
  assert.equal((await main.fork_chat(chat_id, "a1")).suggestion, undefined);
  main.drop_suggestion(chat_id);
  main.flush_all_sync();
  await boot();
  assert.equal(main.chat_meta(chat_id).suggestion, undefined);
});
