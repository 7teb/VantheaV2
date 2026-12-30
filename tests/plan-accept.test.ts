import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import { build, type Plugin } from "esbuild";
import type { AssistantMessage, ChatMeta, ToolStep } from "../shared/chat.ts";
import { assistant_message, chat_dirs_in, make_root, user_message } from "./fixtures/legacy/harness.ts";

const stubs: Record<string, string> = {
  electron:
    "export const app = { getAppPath: () => process.cwd(), getPath: () => process.cwd() }; export const ipcMain = { handle() {}, on() {} }; export const Menu = {}; export const BrowserWindow = class {}; export const shell = {}; export const nativeImage = {};",
  drive: "export const drive = async () => {};",
};

const main_stubs: Plugin = {
  name: "main-stubs",
  setup(builder) {
    builder.onResolve({ filter: /^electron$/ }, () => ({ path: "electron", namespace: "stub" }));
    builder.onResolve({ filter: /[\\/]drive\.ts$/ }, () => ({ path: "drive", namespace: "stub" }));
    builder.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({ contents: stubs[args.path], loader: "js" }));
  },
};

let main: any;
let root = "";

const plan_step = (round: number, text: string | null): ToolStep => ({
  id: `tool:${round}:c${round}_0`,
  round,
  kind: "tool",
  index: 0,
  call_id: `c${round}_0`,
  name: "present_plan",
  args: {},
  status: text === null ? "failed" : "done",
  progress: null,
  approval: null,
  view: text === null ? null : { kind: "plan", text },
  error: text === null ? "plan is required" : null,
  result_text: "",
  started_at: 1,
  ended_at: 2,
});

const chat_with = async (steps: ToolStep[]): Promise<string> => {
  const answer: AssistantMessage = { ...assistant_message("a1", "an ordinary answer"), plan: true };
  const meta: ChatMeta = await main.create_chat("");
  await main.append_message(meta.id, user_message("u1", "plan it"));
  await main.append_message(meta.id, { ...answer, steps: [...answer.steps, ...steps] });
  return meta.id;
};

const accepted = async (steps: ToolStep[], call_id: string | null): Promise<string> => {
  const chat_id = await chat_with(steps);
  await main.accept_plan(chat_id, "a1", call_id);
  return (await main.get_chat(chat_id)).messages.at(-2).text;
};

before(async () => {
  const result = await build({
    stdin: {
      contents: [
        'export { accept_plan } from "./electron/turn/run.ts";',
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
  main = await import("data:text/javascript;base64," + Buffer.from(result.outputFiles[0].contents).toString("base64"));
  root = await make_root("vx-plan-accept-");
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

test("accepting a plan sends the plan that was picked when one message holds two", async () => {
  const plans = [plan_step(1, "Plan A"), plan_step(2, "Plan B")];
  assert.match(await accepted(plans, "c1_0"), /Plan A/);
  const second = await accepted(plans, "c2_0");
  assert.match(second, /Plan B/);
  assert.doesNotMatch(second, /Plan A/);
});

test("without a call id the newest plan of the message is sent, also after a failed plan call", async () => {
  assert.match(await accepted([plan_step(1, "Plan A"), plan_step(2, "Plan B")], null), /Plan B/);
  assert.match(await accepted([plan_step(1, null), plan_step(2, "Plan B")], null), /Plan B/);
});

test("a message without a plan and an unknown call id start no turn", async () => {
  for (const [steps, call_id] of [[[], null], [[plan_step(1, null)], null], [[plan_step(1, "Plan A")], "c9_0"]] as const) {
    const chat_id = await chat_with([...steps]);
    await assert.rejects(main.accept_plan(chat_id, "a1", call_id), /presented no plan/);
    assert.equal((await main.get_chat(chat_id)).messages.length, 2);
  }
});
