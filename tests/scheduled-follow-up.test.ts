import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { build, type Plugin } from "esbuild";
import type { AssistantMessage, ChatMeta, PermissionMode, UserOrigin } from "../shared/chat.ts";
import type { StreamEventBody } from "../shared/events.ts";
import type { ScheduledTask } from "../shared/scheduled.ts";
import { chat_dirs_in, make_root } from "./fixtures/legacy/harness.ts";

const stubs: Record<string, string> = {
  electron:
    "export const app = { getAppPath: () => process.cwd(), getPath: () => process.cwd() }; export const ipcMain = { handle() {}, on() {} }; export const Menu = {}; export const BrowserWindow = class {}; export const shell = {}; export const nativeImage = {}; export const powerMonitor = { on() {}, off() {} };",
  drive: [
    'import { set_streaming } from "./electron/chats/store.ts";',
    'import { unregister_active } from "./electron/turn/active.ts";',
    "export const script = [];",
    "export const drive = async (plan, turn) => {",
    "  for (const body of script.shift() ?? []) turn.emit(body);",
    '  turn.emit({ type: "end", status: "done", error: null });',
    "  set_streaming(plan.chat_id, false);",
    "  unregister_active(plan.chat_id, plan.message_id);",
    "};",
  ].join("\n"),
};

const main_stubs: Plugin = {
  name: "scheduled-follow-up-stubs",
  setup(builder) {
    builder.onResolve({ filter: /^electron$/ }, () => ({ path: "electron", namespace: "stub" }));
    builder.onResolve({ filter: /[\\/]drive\.ts$/ }, () => ({ path: "drive", namespace: "stub" }));
    builder.onResolve({ filter: /[\\/]toast\.ts$/ }, () => ({ path: path.resolve("tests/scheduled-toast-stub.ts") }));
    builder.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({ contents: stubs[args.path], loader: "js", resolveDir: process.cwd() }));
  },
};

const exports = [
  'export { start_scheduled_tasks, stop_scheduled_tasks } from "./electron/scheduled/index.ts";',
  'export { load_scheduled, put_task } from "./electron/scheduled/store.ts";',
  'export { start_task_run } from "./electron/scheduled/run.ts";',
  'export { toasts } from "./electron/scheduled/toast.ts";',
  'export { notify_agent } from "./electron/app/notifications.ts";',
  'export { launch_internal_turn, start_turn } from "./electron/turn/run.ts";',
  'export { script } from "./electron/turn/drive.ts";',
  'export { create_chat, flush_all_sync, get_chat, init_chats, update_meta } from "./electron/chats/store.ts";',
  'export { set_storage_root } from "./electron/storage/paths.ts";',
  'export { init_settings, update_settings } from "./electron/settings/store.ts";',
];

const choice = { model: "deepseek/deepseek-v4.1-flash-1214", effort: "high", pro: false };

const old_time = "2026-01-01T00:00:00.000Z";

const asks = (request_id: string) => ({ type: "tool_approval", call_id: "c0_0", request: { request_id } }) as unknown as StreamEventBody;

let main: any;
let root = "";

before(async () => {
  const built = await build({
    stdin: { contents: exports.join("\n"), resolveDir: process.cwd(), loader: "ts" },
    bundle: true,
    platform: "node",
    format: "esm",
    write: false,
    plugins: [main_stubs],
    logLevel: "silent",
  });
  main = await import("data:text/javascript;base64," + Buffer.from(built.outputFiles[0].contents).toString("base64"));
  root = await make_root("vx-scheduled-follow-up-");
  main.set_storage_root(root);
  await main.init_settings({
    files: { settings: path.join(root, "settings.json"), secrets: path.join(root, "secrets.json"), legacy_settings: path.join(root, "legacy.json") },
    codec: { available: () => true, encrypt: (plain: string) => plain, decrypt: (cipher: string) => cipher },
    on_change: () => undefined,
  });
  await main.init_chats({
    dirs: chat_dirs_in(root),
    legacy_root: path.join(root, "no-legacy"),
    events: { changed: () => {}, removed: () => {}, appended: () => {}, truncated: () => {}, questions: () => {} },
  });
  await main.load_scheduled(path.join(root, "scheduled.json"));
  main.start_scheduled_tasks(new Promise(() => {}));
});

beforeEach(async () => {
  await main.update_settings({ mode: "auto" });
  main.script.length = 0;
  main.toasts.length = 0;
});

after(async () => {
  main?.stop_scheduled_tasks();
  main?.flush_all_sync();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const make_task = async (mode: PermissionMode): Promise<ScheduledTask> => {
  const chat: ChatMeta = await main.create_chat("");
  await main.update_meta(chat.id, { title: "Nightly build" });
  const task: ScheduledTask = {
    id: `task-${chat.id}`,
    chat_id: chat.id,
    prompt: "Build it",
    interval: "24h",
    enabled: true,
    choice,
    mode,
    created_at: old_time,
    updated_at: old_time,
    next_run_at: old_time,
    last_run: null,
    runs: [],
  };
  main.put_task(task);
  return task;
};

const run_task = async (task: ScheduledTask) => (await main.start_task_run(task.id, "schedule")).settled;

const turns_of = async (chat_id: string): Promise<AssistantMessage[]> => (await main.get_chat(chat_id)).messages.filter((message: { role: string }) => message.role === "assistant");

const next_turn = async (chat_id: string, start: () => unknown): Promise<AssistantMessage> => {
  const known = (await turns_of(chat_id)).length;
  await start();
  for (let tries = 0; tries < 1000; tries += 1) {
    const last = (await turns_of(chat_id))[known];
    if (last && last.status !== "streaming") {
      return last;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`no new turn ended in chat ${chat_id}`);
};

const report_arrives = (chat_id: string, ...bodies: StreamEventBody[]): Promise<AssistantMessage> =>
  next_turn(chat_id, () => {
    main.script.push(bodies);
    main.notify_agent({ kind: "workflow", workflow: { chat_id, run_id: "wf_1", name: "build", status: "completed", text: "the build ended" } });
  });

const user_message = (chat_id: string): Promise<AssistantMessage> =>
  next_turn(chat_id, () => main.start_turn({ chat_id, text: "And the tests?", attachment_ids: [], ...choice, mode: "auto", plan: false, origin: "user" }, [], "user"));

test("a result that arrives after a scheduled run continues it in the task's own mode", async () => {
  for (const mode of ["ask", "full"] as const) {
    const task = await make_task(mode);
    await run_task(task);
    assert.equal((await report_arrives(task.chat_id)).mode, mode);
    assert.equal((await report_arrives(task.chat_id)).mode, mode, "a second result");
    const resumed = await main.launch_internal_turn(task.chat_id, "auto_resume" satisfies UserOrigin, "Continue.", { plan: false });
    await resumed.finished;
    assert.equal((await turns_of(task.chat_id)).at(-1)?.mode, mode, "after the Claude limit reset");
  }
});

test("a follow-up of a scheduled run that waits for an approval notifies once per approval", async () => {
  const task = await make_task("ask");
  await run_task(task);
  await report_arrives(task.chat_id, asks("r1"), asks("r1"), asks("r2"));
  const target = { task_id: task.id, chat_id: task.chat_id, name: "Nightly build", project_path: "" };
  const waiting = main.toasts.filter((toast: { kind: string }) => toast.kind === "waiting");
  assert.deepEqual(waiting.map((toast: { target: unknown }) => toast.target), [target, target]);
});

test("a follow-up of the user's own turn keeps the global mode, in a task chat as in any other", async () => {
  const task = await make_task("full");
  await run_task(task);
  await user_message(task.chat_id);
  assert.equal((await report_arrives(task.chat_id, asks("r1"))).mode, "auto");
  assert.equal(main.toasts.some((toast: { kind: string }) => toast.kind === "waiting"), false);
  await main.update_settings({ mode: "ask" });
  const chat: ChatMeta = await main.create_chat("");
  await user_message(chat.id);
  assert.equal((await report_arrives(chat.id)).mode, "ask");
});
