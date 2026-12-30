import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import { build, type Plugin } from "esbuild";
import type { AssistantMessage, Chat } from "../shared/chat.ts";
import { chat_dirs_in, make_root } from "./fixtures/legacy/harness.ts";

const stubs: Record<string, string> = {
  electron:
    "module.exports = { app: { getAppPath: () => process.cwd(), getPath: () => process.cwd(), getVersion: () => '1.0.0', quit() {} }, ipcMain: { handle() {}, on() {} }, BrowserWindow: { getAllWindows: () => [] } };",
  drive: [
    'import { set_streaming } from "./electron/chats/store.ts";',
    'import { unregister_active } from "./electron/turn/active.ts";',
    "export const drive = async (plan, turn) => {",
    "  if (plan.plan) {",
    '    turn.emit({ type: "tool_call", round: 0, index: 0, call_id: "c0_0", name: "present_plan", args: {} });',
    '    turn.emit({ type: "tool_end", call_id: "c0_0", status: "done", view: { kind: "plan", text: "1. Do it" }, error: null, result_text: "shown" });',
    "  }",
    '  turn.emit({ type: "end", status: "done", error: null });',
    "  set_streaming(plan.chat_id, false);",
    "  unregister_active(plan.chat_id, plan.message_id);",
    "};",
  ].join("\n"),
};

const main_stubs: Plugin = {
  name: "session-restart-stubs",
  setup(builder) {
    builder.onResolve({ filter: /^electron$/ }, () => ({ path: "electron", namespace: "stub" }));
    builder.onResolve({ filter: /[\\/]turn[\\/]drive\.ts$|^\.\/drive\.ts$/ }, () => ({ path: "drive", namespace: "stub" }));
    builder.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({ contents: stubs[args.path], loader: "js", resolveDir: process.cwd() }));
  },
};

const exports = [
  'export { start_api } from "./electron/api/server.ts";',
  'export { register_chats_ipc } from "./electron/ipc/chats.ts";',
  'export { register_turn_ipc } from "./electron/ipc/turn.ts";',
  'export { run_options } from "./electron/turn/run-options.ts";',
  'export { flush_all_sync, init_chats } from "./electron/chats/store.ts";',
  'export { set_storage_root } from "./electron/storage/paths.ts";',
  'export { init_settings } from "./electron/settings/store.ts";',
];

const token = "t".repeat(40);

const second_model = "deepseek/deepseek-v4.1-flash-1214";

let bundle = "";
let root = "";
let project = "";
let starts = 0;

type Instance = { main: any; send: (method: string, pathname: string, body?: unknown) => Promise<any>; stop: () => Promise<void> };

before(async () => {
  const built = await build({
    stdin: { contents: exports.join("\n"), resolveDir: process.cwd(), loader: "ts" },
    bundle: true,
    platform: "node",
    format: "esm",
    write: false,
    plugins: [main_stubs],
    external: ["@anthropic-ai/claude-agent-sdk", "node-pty"],
    banner: { js: `import { createRequire as bundle_require } from "node:module"; const require = bundle_require(${JSON.stringify(`file:///${process.cwd().replaceAll("\\", "/")}/tests/session-restart.js`)});` },
    logLevel: "silent",
  });
  bundle = Buffer.from(built.outputFiles[0].contents).toString("utf8");
  root = await make_root("vx-session-restart-");
  project = path.join(root, "project");
  await fs.mkdir(project);
});

after(async () => {
  await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

const start_instance = async (): Promise<Instance> => {
  starts += 1;
  const main = await import("data:text/javascript;base64," + Buffer.from(`${bundle}\nexport const start_number = ${starts};`).toString("base64"));
  const data = path.join(root, "data");
  main.set_storage_root(data);
  await main.init_settings({
    files: { settings: path.join(data, "settings.json"), secrets: path.join(data, "secrets.json"), legacy_settings: path.join(data, "legacy.json") },
    codec: { available: () => true, encrypt: (plain: string) => plain, decrypt: (cipher: string) => cipher },
    on_change: () => undefined,
  });
  await main.init_chats({
    dirs: chat_dirs_in(data),
    legacy_root: path.join(data, "no-legacy"),
    events: { changed: () => {}, removed: () => {}, appended: () => {}, truncated: () => {}, questions: () => {} },
  });
  main.register_chats_ipc();
  main.register_turn_ipc();
  const api = await main.start_api({ port: 0, data_dir: data, app_dir: path.join(root, "app"), lease_stdin: false, token, openrouter_key: "" });
  const send = async (method: string, pathname: string, body?: unknown) => {
    const response = await fetch(`${api.url}${pathname}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const text = await response.text();
    assert.ok(response.ok, `${method} ${pathname}: ${response.status} ${text}`);
    return text ? JSON.parse(text) : null;
  };
  const stop = async () => {
    await api.close();
    main.flush_all_sync();
  };
  return { main, send, stop };
};

const with_instance = async <T>(work: (instance: Instance) => Promise<T>): Promise<T> => {
  const instance = await start_instance();
  try {
    return await work(instance);
  } finally {
    await instance.stop();
  }
};

const turn_of = async ({ send }: Instance, session_id: string, message_id: string): Promise<AssistantMessage> => {
  for (let tries = 0; tries < 1000; tries += 1) {
    const chat: Chat = await send("GET", `/v1/sessions/${session_id}`);
    const message = chat.messages.find((entry) => entry.id === message_id);
    if (message?.role === "assistant" && message.status !== "streaming") {
      return message;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`turn ${message_id} did not end`);
};

const prompt = async (instance: Instance, session_id: string, body: Record<string, unknown> = {}) => {
  const started = await instance.send("POST", `/v1/sessions/${session_id}/prompt`, { text: "look around", ...body });
  return turn_of(instance, session_id, started.message_id);
};

const create = (instance: Instance, options: Record<string, unknown> = {}): Promise<{ id: string }> => instance.send("POST", "/v1/sessions", { cwd: project, ...options });

test("the options given at sessions.create still hold after the instance restarted", async () => {
  const [asking, plain] = await with_instance(async (instance) => [await create(instance, { mode: "ask", approvals: "client", model: second_model, effort: "low" }), await create(instance)]);
  await with_instance(async (instance) => {
    const turn = await prompt(instance, asking.id);
    assert.deepEqual([turn.mode, turn.model, turn.effort], ["ask", second_model, "low"]);
    assert.equal(instance.main.run_options(asking.id).approvals, "client");
    const overridden = await prompt(instance, asking.id, { mode: "full" });
    assert.equal(overridden.mode, "full");
    const untouched = await prompt(instance, plain.id);
    assert.equal(untouched.mode, "auto");
    assert.equal(instance.main.run_options(plain.id).approvals, "reject");
  });
});

test("a plan accepted after a restart runs with the options of the prompt that asked for it", async () => {
  const { session, planned } = await with_instance(async (instance) => {
    const created = await create(instance);
    return { session: created, planned: await prompt(instance, created.id, { plan: true, mode: "ask", approvals: "client", model: second_model }) };
  });
  await with_instance(async (instance) => {
    const started = await instance.send("POST", `/v1/sessions/${session.id}/plan/accept`, { message_id: planned.id });
    const turn = await turn_of(instance, session.id, started.message_id);
    assert.deepEqual([turn.plan, turn.mode, turn.model], [false, "ask", second_model]);
    assert.equal(instance.main.run_options(session.id).approvals, "client");
    const next = await prompt(instance, session.id);
    assert.equal(next.mode, "auto");
  });
});

test("stored options of removed sessions and models are dropped and an unreadable file does not keep the instance from starting", async (t) => {
  const file = path.join(root, "data", "v2", "api-sessions.json");
  const removed = await with_instance(async (instance) => {
    const session = await create(instance, { mode: "ask" });
    assert.match(await fs.readFile(file, "utf8"), new RegExp(session.id));
    await instance.send("DELETE", `/v1/sessions/${session.id}`);
    return session;
  });
  await with_instance(async (instance) => {
    await create(instance, { mode: "full" });
    assert.doesNotMatch(await fs.readFile(file, "utf8"), new RegExp(removed.id));
  });
  const stale = await with_instance((instance) => create(instance, { mode: "ask", model: second_model }));
  await fs.writeFile(file, (await fs.readFile(file, "utf8")).replaceAll(second_model, "vendor/no-longer-listed"));
  await with_instance(async (instance) => {
    const turn = await prompt(instance, stale.id);
    assert.equal(turn.mode, "ask");
    assert.notEqual(turn.model, "vendor/no-longer-listed");
  });
  await fs.writeFile(file, "{ broken");
  const errors = t.mock.method(console, "error", () => undefined);
  await with_instance(async (instance) => {
    const session = await create(instance, { mode: "ask" });
    assert.equal((await prompt(instance, session.id)).mode, "ask");
  });
  assert.ok(errors.mock.calls.some((call) => String(call.arguments[0]).startsWith("[api]") && String(call.arguments[0]).includes(file)));
});
