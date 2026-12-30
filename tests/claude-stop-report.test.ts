import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import { build, type Plugin } from "esbuild";
import type { AssistantMessage, Message } from "../shared/chat.ts";
import { chat_dirs_in } from "./fixtures/legacy/harness.ts";

const stubs: Record<string, string> = {
  electron: "module.exports = { app: { getAppPath: () => process.cwd(), getPath: () => process.cwd() }, ipcMain: { handle() {}, on() {} }, BrowserWindow: { getAllWindows: () => [] } };",
  title: "export const start_title = () => {};",
  fire: [
    "export const steer_check = { release: null };",
    "export const fire_hooks = async (identity, event, target, input) => {",
    "  if (input.origin === 'steer') {",
    "    await new Promise((resolve) => { steer_check.release = resolve; });",
    "  }",
    "  return identity.signal.aborted ? { aborted: true } : { aborted: false, blocks: [], contexts: [], runs: [] };",
    "};",
  ].join("\n"),
};

const stop_stubs: Plugin = {
  name: "stop-report-stubs",
  setup(builder) {
    builder.onResolve({ filter: /^electron$/ }, () => ({ path: "electron", namespace: "stub" }));
    builder.onResolve({ filter: /[\\/]side[\\/]title\.ts$/ }, () => ({ path: "title", namespace: "stub" }));
    builder.onResolve({ filter: /[\\/]fire\.ts$/ }, () => ({ path: "fire", namespace: "stub" }));
    builder.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({ contents: stubs[args.path], loader: "js" }));
  },
};

const exports = [
  'export { launch_internal_turn, steer_turn, stop_turn } from "./electron/turn/run.ts";',
  'export { set_event_notes_hook, set_turn_finished_hook } from "./electron/turn/drive.ts";',
  'export { steer_check } from "./electron/hooks/fire.ts";',
  'export { deliver_report, flush_reports, set_agent_continuation } from "./electron/agents/reports.ts";',
  'export { deliver_pending_events, notify_agent, notify_background_finished, take_background_notes } from "./electron/app/notifications.ts";',
  'export { create_chat, flush_all_sync, get_chat, init_chats } from "./electron/chats/store.ts";',
  'export { set_storage_root } from "./electron/storage/paths.ts";',
  'export { init_settings, update_settings } from "./electron/settings/store.ts";',
  'export { set_claude_runtime } from "./electron/claude/runtime.ts";',
  'export { fake_runtime, settle, until } from "./tests/claude-turn-kit.ts";',
  'export { assistant, block_stop, delta, init, json_delta, result, start, stop, text_response, tool_block, tool_use } from "./tests/claude-frames.ts";',
];

const bundle_url = pathToFileURL(path.join(process.cwd(), "tests", "claude-stop-report.bundle.js")).href;

const choice = { model: "anthropic/claude-opus-5.5", effort: "", pro: false };

let main: any;
let root = "";

before(async () => {
  const built = await build({
    stdin: { contents: exports.join("\n"), resolveDir: process.cwd(), loader: "ts" },
    bundle: true,
    platform: "node",
    format: "esm",
    write: false,
    plugins: [stop_stubs],
    external: ["@anthropic-ai/claude-agent-sdk"],
    define: { "import.meta.url": JSON.stringify(bundle_url) },
    banner: { js: `import { createRequire as bundle_require } from "node:module"; const require = bundle_require(${JSON.stringify(bundle_url)});` },
    logLevel: "silent",
  });
  main = await import("data:text/javascript;base64," + Buffer.from(built.outputFiles[0].contents).toString("base64"));
  root = await fs.mkdtemp(path.join(os.tmpdir(), "vx-tmp-claude-stop-report-"));
  main.set_storage_root(root);
  await main.init_settings({
    files: { settings: path.join(root, "settings.json"), secrets: path.join(root, "secrets.json"), legacy_settings: path.join(root, "legacy.json") },
    codec: { available: () => true, encrypt: (plain: string) => plain, decrypt: (cipher: string) => cipher },
    on_change: () => undefined,
  });
  await main.update_settings({ suggest_next: false, claude_billing: "claude" });
  await main.init_chats({
    dirs: chat_dirs_in(root),
    legacy_root: path.join(root, "no-legacy"),
    events: { changed: () => {}, removed: () => {}, appended: () => {}, truncated: () => {}, questions: () => {} },
  });
  main.set_agent_continuation(main.notify_agent);
  main.set_event_notes_hook(main.take_background_notes);
  main.set_turn_finished_hook((chat_id: string) => {
    main.flush_reports(chat_id);
    main.deliver_pending_events(chat_id);
  });
});

after(async () => {
  main?.flush_all_sync();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

const now = "2026-12-30T10:00:00.000Z";

const report = (chat_id: string) => ({
  chat_id,
  agent_id: "agent_1",
  run_id: "run_1",
  name: "Parser reviewer",
  profile: "worker",
  model: "test/model",
  status: "completed",
  started_at: now,
  ended_at: now,
  report_path: null,
  stop_reason: "",
});

const background_task = (chat_id: string) => ({ id: "bg_1", chat_id, name: "Nightly build", command: "npm run build", shell: "powershell", cwd: root, status: "completed", exit_code: 0, started_at: now, ended_at: now, output_tail: "" });

const output = { tail: () => "built", chars: () => 5, text: () => "built" };

const call_frames = () => [
  main.init(),
  main.start("m1"),
  main.tool_block(0, "tu-1", "datetime"),
  main.json_delta(0, "{}"),
  main.assistant("m1", [main.tool_use("tu-1", "datetime", {})], { uuid: "u-tu-1" }),
  main.block_stop(0),
  main.delta("tool_use"),
  main.stop(),
];

const interrupt_during_steer_check = async (interrupt: (chat_id: string, query: any) => void) => {
  const fake = main.fake_runtime();
  main.set_claude_runtime(fake.runtime);
  let tool_ended = false;
  const chat = await main.create_chat("");
  const launched = await main.launch_internal_turn(chat.id, "user", "review the parser", { choice, watch: (body: { type: string }) => void (tool_ended ||= body.type === "tool_end") });
  const query = await fake.opened();
  await query.next_push();
  main.deliver_report(report(chat.id));
  main.notify_background_finished(background_task(chat.id), output);
  await main.steer_turn(chat.id, "also look at the lexer", [], "steer-1");
  query.send(...call_frames());
  const called = query.call("datetime", {}, "tu-1").catch(() => null);
  await main.until(() => tool_ended && main.steer_check.release, "the tool call to end while the steer is checked");
  await main.settle();
  interrupt(chat.id, query);
  await main.settle();
  main.steer_check.release();
  main.steer_check.release = null;
  await Promise.all([launched.finished, called]);
  const messages: Message[] = (await main.get_chat(chat.id)).messages;
  const turn = messages.find((message): message is AssistantMessage => message.id === launched.started.message_id);
  return { chat_id: chat.id as string, fake, turn };
};

const finish_follow_up = async (fake: any, index: number): Promise<string> => {
  const query = await fake.opened(index);
  const pushed = await query.next_push();
  query.send(main.init(`sess-${index}`), ...main.text_response(`f${index}`, "Noted"), main.result());
  return JSON.stringify(pushed.message.content);
};

for (const [name, status, interrupt] of [
  ["Stop", "stopped", (chat_id: string) => main.stop_turn(chat_id)],
  ["a crash of Claude Code", "failed", (_chat_id: string, query: any) => query.crash(new Error("the process died"))],
] as const) {
  test(`a report and a background result survive ${name} while a steer is still being checked`, { timeout: 30_000 }, async (t) => {
    t.mock.method(console, "error", () => undefined);
    t.mock.method(console, "warn", () => undefined);
    const { fake, turn } = await interrupt_during_steer_check(interrupt);
    assert.equal(turn?.status, status);
    const delivered = `${await finish_follow_up(fake, 2)}\n${await finish_follow_up(fake, 3)}`;
    assert.match(delivered, /Parser reviewer/);
    assert.match(delivered, /Nightly build/);
  });
}
