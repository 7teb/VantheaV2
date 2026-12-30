import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import { build, type Plugin } from "esbuild";
import type { AssistantMessage, CompactionStep, Message, UserOrigin } from "../shared/chat.ts";
import { assistant_message, chat_dirs_in, make_root, user_message } from "./fixtures/legacy/harness.ts";

const stubs: Record<string, string> = {
  electron:
    "export const app = { getAppPath: () => process.cwd(), getPath: () => process.cwd() }; export const ipcMain = { handle() {}, on() {} }; export const Menu = {}; export const BrowserWindow = class {}; export const shell = {}; export const nativeImage = {};",
  drive: "export const drive = async () => {};",
};

const main_stubs: Plugin = {
  name: "keeps-plan-stubs",
  setup(builder) {
    builder.onResolve({ filter: /^electron$/ }, () => ({ path: "electron", namespace: "stub" }));
    builder.onResolve({ filter: /[\\/]drive\.ts$/ }, () => ({ path: "drive", namespace: "stub" }));
    builder.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({ contents: stubs[args.path], loader: "js" }));
  },
};

let main: any;
let root = "";

before(async () => {
  const built = await build({
    stdin: {
      contents: [
        'export { continue_turn, edit_turn, launch_internal_turn, start_internal_turn } from "./electron/turn/run.ts";',
        'export { append_message, create_chat, flush_all_sync, get_chat, init_chats } from "./electron/chats/store.ts";',
        'export { set_storage_root } from "./electron/storage/paths.ts";',
      ].join("\n"),
      resolveDir: process.cwd(),
      loader: "ts",
    },
    bundle: true,
    platform: "node",
    format: "esm",
    write: false,
    plugins: [main_stubs],
    logLevel: "silent",
  });
  main = await import("data:text/javascript;base64," + Buffer.from(built.outputFiles[0].contents).toString("base64"));
  root = await make_root("vx-keeps-plan-");
  main.set_storage_root(root);
  await main.init_chats({
    dirs: chat_dirs_in(root),
    legacy_root: path.join(root, "no-legacy"),
    events: { changed: () => {}, removed: () => {}, appended: () => {}, truncated: () => {}, questions: () => {} },
  });
});

after(async () => {
  main?.flush_all_sync();
  await fs.rm(root, { recursive: true, force: true });
});

const interrupted = (id: string, plan: boolean): AssistantMessage => ({ ...assistant_message(id, "looking around", "interrupted"), plan });

const answered = (id: string, plan: boolean): AssistantMessage => ({ ...assistant_message(id, "answer", "done"), plan });

const started_plan = async (messages: Message[], start: (chat_id: string) => Promise<{ message_id: string }>): Promise<boolean> => {
  const chat = await main.create_chat("");
  for (const message of messages) {
    await main.append_message(chat.id, message);
  }
  const { message_id } = await start(chat.id);
  return (await main.get_chat(chat.id)).messages.find((message: Message) => message.id === message_id).plan;
};

const continued_plan = (messages: Message[]) => started_plan(messages, (chat_id) => main.continue_turn(chat_id));

const edited_plan = (messages: Message[], message_id: string) => started_plan(messages, (chat_id) => main.edit_turn(chat_id, message_id, "look at the parser first"));

test("Continue keeps an interrupted plan-mode turn in plan mode", async () => {
  assert.equal(await continued_plan([user_message("u1", "plan it"), interrupted("a1", true)]), true);
});

test("Continue after an accepted plan stays out of plan mode", async () => {
  assert.equal(await continued_plan([user_message("u1", "plan it"), { ...interrupted("a1", true), status: "done" }, { ...user_message("u2", "Implement"), origin: "plan_accept" }, interrupted("a2", false)]), false);
});

test("an edited or regenerated message runs in the mode its own answer had", async () => {
  const planned: Message[] = [user_message("u1", "plan it"), answered("a1", true)];
  const later: Message[] = [...planned, user_message("u2", "just do it"), answered("a2", false)];
  assert.equal(await edited_plan(planned, "u1"), true);
  assert.equal(await edited_plan(later, "u1"), true);
  assert.equal(await edited_plan(later, "u2"), false);
  assert.equal(await edited_plan([user_message("u1", "just do it"), answered("a1", false), user_message("u2", "plan it"), answered("a2", true)], "u1"), false);
});

const event_origins: UserOrigin[] = ["background", "agent_report", "agent_update", "workflow"];

const after_event = (messages: Message[], origin: UserOrigin = "agent_report") => started_plan(messages, (chat_id) => main.start_internal_turn(chat_id, origin, "the build ended"));

const compacted = (id: string, steps: CompactionStep[]): AssistantMessage => ({ ...assistant_message(id, "", steps.length ? "done" : "failed"), plan: false, steps });

test("a result that arrives after a plan-mode turn starts the follow-up in plan mode", async () => {
  for (const origin of event_origins) {
    assert.equal(await after_event([user_message("u1", "plan it"), answered("a1", true)], origin), true, origin);
  }
  const chained: Message[] = [user_message("u1", "plan it"), answered("a1", true), { ...user_message("u2", "the search ended"), origin: "background" }, answered("a2", true)];
  assert.equal(await after_event(chained), true);
});

test("a compaction between the plan-mode turn and the result does not end plan mode", async () => {
  const step: CompactionStep = { id: "compaction:0", round: 0, kind: "compaction", source: "manual", status: "done" };
  const planned: Message[] = [user_message("u1", "plan it"), answered("a1", true)];
  assert.equal(await after_event([...planned, compacted("c1", [step])]), true);
  assert.equal(await after_event([...planned, compacted("c1", [])]), true);
});

test("a result after an accepted plan or a normal turn starts the follow-up with write access", async () => {
  const accepted: Message[] = [user_message("u1", "plan it"), answered("a1", true), { ...user_message("u2", "Implement"), origin: "plan_accept" }, answered("a2", false)];
  assert.equal(await after_event(accepted), false);
  assert.equal(await after_event([user_message("u1", "just do it"), answered("a1", false)]), false);
});

test("a scheduled run stays out of plan mode after a plan-mode turn in its chat", async () => {
  const run = (chat_id: string) => main.launch_internal_turn(chat_id, "scheduled", "check the news").then((launched: { started: { message_id: string } }) => launched.started);
  assert.equal(await started_plan([user_message("u1", "plan it"), answered("a1", true)], run), false);
});
