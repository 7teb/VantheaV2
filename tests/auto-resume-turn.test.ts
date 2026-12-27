import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import { build, type Plugin } from "esbuild";
import type { SDKControlGetUsageResponse } from "@anthropic-ai/claude-agent-sdk";
import { hook } from "./hooks-kit.ts";
import { assistant_message, chat_dirs_in, user_message } from "./fixtures/legacy/harness.ts";

const choice = { model: "anthropic/claude-opus-5.5", effort: "", pro: false };

const stubs: Record<string, string> = {
  electron:
    "module.exports = { app: { getAppPath: () => process.cwd(), getPath: () => process.cwd() }, ipcMain: { handle() {}, on() {} }, BrowserWindow: { getAllWindows: () => [] }, powerMonitor: { on() {}, off() {} } };",
  title: "export const start_title = () => {};",
};

const main_stubs: Plugin = {
  name: "auto-resume-stubs",
  setup(builder) {
    builder.onResolve({ filter: /^electron$/ }, () => ({ path: "electron", namespace: "stub" }));
    builder.onResolve({ filter: /[\\/]side[\\/]title\.ts$/ }, () => ({ path: "title", namespace: "stub" }));
    builder.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({ contents: stubs[args.path], loader: "js" }));
  },
};

const exports = [
  'export { auto_resume_turn_ended, start_auto_resume, stop_auto_resume } from "./electron/auto-resume/index.ts";',
  'export { edit_turn, launch_internal_turn, stop_turn } from "./electron/turn/run.ts";',
  'export { is_active, user_stopped } from "./electron/turn/active.ts";',
  'export { set_turn_finished_hook } from "./electron/turn/drive.ts";',
  'export { append_message, update_meta, chat_meta, create_chat, flush_all_sync, get_chat, init_chats } from "./electron/chats/store.ts";',
  'export { set_storage_root } from "./electron/storage/paths.ts";',
  'export { init_media } from "./electron/media/files.ts";',
  'export { init_settings, update_settings } from "./electron/settings/store.ts";',
  'export { set_claude_runtime } from "./electron/claude/runtime.ts";',
  'export { fake_runtime, until } from "./tests/claude-turn-kit.ts";',
  'export { init, rate_limit, result, text_response } from "./tests/claude-frames.ts";',
];

const bundle_url = pathToFileURL(path.join(process.cwd(), "tests", "auto-resume-turn.bundle.js")).href;

let main: any;
let root = "";
let project = "";

before(async () => {
  const built = await build({
    stdin: { contents: exports.join("\n"), resolveDir: process.cwd(), loader: "ts" },
    bundle: true,
    platform: "node",
    format: "esm",
    write: false,
    plugins: [main_stubs],
    external: ["@anthropic-ai/claude-agent-sdk"],
    define: { "import.meta.url": JSON.stringify(bundle_url) },
    banner: { js: `import { createRequire as bundle_require } from "node:module"; const require = bundle_require(${JSON.stringify(bundle_url)});` },
    logLevel: "silent",
  });
  main = await import("data:text/javascript;base64," + Buffer.from(built.outputFiles[0].contents).toString("base64"));
  root = await fs.mkdtemp(path.join(os.tmpdir(), "vx-tmp-auto-resume-"));
  project = path.join(root, "project");
  await fs.mkdir(project);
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
  await main.init_chats({
    dirs: chat_dirs_in(root),
    legacy_root: path.join(root, "no-legacy"),
    events: { changed: () => {}, removed: () => {}, appended: () => {}, truncated: () => {}, questions: () => {} },
  });
  await main.update_settings({ claude_billing: "claude", language: "en" });
});

after(async () => {
  main?.stop_auto_resume();
  main?.flush_all_sync();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

test("a turn stopped by the Claude limit goes on by itself in the same Claude session after the reset", async () => {
  const fake = main.fake_runtime();
  fake.usage = { subscription_type: "max", rate_limits_available: true, rate_limits: { five_hour: { utilization: 0, resets_at: null }, seven_day: { utilization: 13, resets_at: null } } } as unknown as SDKControlGetUsageResponse;
  main.set_claude_runtime(fake.runtime);
  main.set_turn_finished_hook(main.auto_resume_turn_ended);
  main.start_auto_resume(Promise.resolve());
  const chat = await main.create_chat(project);
  const launched = await main.launch_internal_turn(chat.id, "user", "build the parser", { choice, plan: true });
  const resets = Math.ceil(Date.now() / 1000) + 1;
  (await fake.opened(1)).send(main.init("sess-limit"), main.rate_limit({ status: "rejected", rateLimitType: "five_hour", resetsAt: resets }));
  await launched.finished;
  await main.until(() => main.chat_meta(chat.id)?.auto_resume !== undefined, "the pending resume");
  assert.deepEqual(main.chat_meta(chat.id).auto_resume, { message_id: launched.started.message_id, at: new Date(resets * 1000).toISOString() });

  const check = await fake.opened(2);
  assert.ok(Date.now() >= resets * 1000);
  assert.deepEqual(check.options.tools, []);
  const resumed = await fake.opened(3);
  assert.equal(resumed.options.resume, "sess-limit");
  const opening = JSON.stringify((await resumed.next_push()).message.content);
  assert.match(opening, /The previous turn failed/);
  assert.match(opening, /The last turn ended because I hit my Claude usage limit\. The limit has reset now, please continue where you stopped\./);
  assert.match(opening, /Keep answering in the language of the conversation/);
  resumed.send(main.init("sess-limit"), ...main.text_response("m2", "The parser is done."), main.result());
  await main.until(() => main.chat_meta(chat.id)?.streaming === false && fake.queries.length === 3, "the end of the resumed turn");

  const { messages, auto_resume } = await main.get_chat(chat.id);
  assert.equal(auto_resume, undefined);
  assert.equal(messages.length, 4);
  assert.deepEqual([messages[2].origin, messages[2].text], ["auto_resume", "The last turn ended because I hit my Claude usage limit. The limit has reset now, please continue where you stopped."]);
  assert.equal(messages[3].plan, true);
  assert.equal(messages[3].status, "done");
});

for (const configured of [false, true]) {
  test(`Stop during removal of the edited tail prevents a query, prompt hook = ${configured}`, async (t) => {
    const fake = main.fake_runtime();
    main.set_claude_runtime(fake.runtime);
    const chat = await main.create_chat(project);
    const id = chat.id;
    const attachment = { id: "att_edit_stop.txt", name: "tail.txt", kind: "file" as const, size: 3, mime: "text/plain", vision_note: null };
    const full = path.join(root, "v2", "media", "attachments", attachment.id);
    await fs.writeFile(full, "old");
    for (const message of [user_message("u1", "first"), { ...assistant_message("a1", "old"), plan: true }, user_message("u2", "next", [attachment]), assistant_message("a2", "tail")]) {
      await main.append_message(id, message);
    }
    await main.update_meta(id, { choice });
    const unlink = fs.unlink;
    let observed = "";
    t.mock.method(fs, "unlink", async (file: Parameters<typeof unlink>[0]) => {
      if (String(file) === full) {
        observed = (await main.get_chat(id)).messages.at(-1).status;
        main.stop_turn(id);
      }
      await unlink(file);
    });
    const hooks = configured ? [hook({ event: "UserPromptSubmit" })] : [];
    await main.update_settings({ hooks: { global: hooks, projects: {} } });
    const started = await main.edit_turn(id, "u1", "edited private request");
    assert.equal(observed, "streaming");
    await main.until(() => !main.is_active(id) || fake.queries.length > 0, "edit termination or unexpected query");
    if (fake.queries.length) {
      main.stop_turn(id);
    }
    assert.equal(fake.queries.length, 0);
    assert.equal(main.user_stopped(id), true);
    const edited = await main.get_chat(id);
    const last = edited.messages.at(-1);
    assert.deepEqual([last.id, last.status, last.last_seq, edited.streaming], [started.message_id, "stopped", 1, false]);
    await assert.rejects(fs.access(full), { code: "ENOENT" });
    assert.equal(last.error?.kind, configured ? "hook" : undefined);
    await main.update_settings({ hooks: { global: [], projects: {} } });
    const next = await main.launch_internal_turn(id, "user", "new turn", { choice, plan: true });
    const fresh = await fake.opened(1);
    assert.equal(main.user_stopped(id), false);
    const opening = JSON.stringify((await fresh.next_push()).message.content);
    assert.match(opening, /new turn/);
    if (configured) assert.doesNotMatch(opening, /edited private request/);
    fresh.send(main.init("sess-edit"), ...main.text_response("m3", "Ready."), main.result());
    await next.finished;
    assert.equal((await main.get_chat(id)).messages.at(-1).status, "done");
  });
}
