import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { build, type Plugin } from "esbuild";
import type { ModelChoice, ModelEntry } from "../shared/models.ts";
import { budget_for_estimate, measure_request, sent_estimate } from "../electron/context/calibration.ts";
import { compaction_due } from "../electron/context/compact.ts";
import { trimmed_stub } from "../electron/context/trim.ts";
import { removed_output_stub, type WindowedModel } from "../electron/context/window.ts";
import { ModelError } from "../electron/model/errors.ts";
import type { ApiMessage, ApiToolMessage } from "../electron/model/types.ts";
import { run_compaction_turn, run_turn_loop } from "../electron/turn/loop.ts";
import { counted, is_note_call, recording, setup } from "./turn-compaction-harness.ts";
import { completed, ends, model, use_media_root } from "./turn-loop-harness.ts";

use_media_root();

const haiku = { ...model, context_length: 100_000, compact_at: 0.95, max_output: 128_000, window: 1_000_000 };

const narrow = { ...haiku, window: 150_000 };

const opus = { ...model, context_length: 1_000_000, compact_at: 0.95, max_output: 128_000 };

const deepseek = { ...model, context_length: 512_000, compact_at: 0.95, max_output: 393_216, window: 1_048_576 };

const minimax = { ...model, context_length: 400_000, compact_at: 0.9, max_output: 524_288, window: 1_000_000 };

const outputs = (messages: ApiMessage[]) => messages.filter((message): message is ApiToolMessage => message.role === "tool").map((message) => message.content);

const reads = (count: number) => Array.from({ length: count }, (_, index) => ({ index, id: `p${index}`, name: "read_file", arguments: "{}" }));

const reading = (rounds: number, parallel: number) => {
  let working = 0;
  return recording((request) => {
    const usage = counted(request, 1);
    if (is_note_call(request)) {
      return completed({ content: "TASK: t", usage });
    }
    working += 1;
    return working <= rounds ? completed({ tool_calls: reads(parallel), finish_reason: "tool_calls", usage }) : completed({ content: "fixed", usage });
  });
};

const system_of = (h: ReturnType<typeof setup>["h"], tokens: number) => {
  h.messages[0] = { role: "system", content: "s".repeat(tokens * 4) };
};

const trimmed = (h: ReturnType<typeof setup>["h"]) => h.events.some((event) => event.type === "notice" && event.notice === "context_trimmed");

test("a chosen context limit below the model's window never takes away results the model has not seen", async () => {
  const { calls, stream } = reading(2, 3);
  const { h } = setup(stream, "x".repeat(99_000));
  h.session.model = haiku;
  system_of(h, 26_000);
  await run_turn_loop(h.session, h.messages);
  const work = calls.filter((call) => !is_note_call(call.request));
  assert.equal(work.length, 3);
  for (const call of work.slice(1)) {
    assert.equal(outputs(call.messages).slice(-3).filter((text) => text === removed_output_stub).length, 0);
  }
  assert.ok(calls.some((call) => is_note_call(call.request)), "the limit still sets the compaction point");
  assert.equal(calls.every((call) => !outputs(call.messages).includes(removed_output_stub)), true);
  assert.equal(trimmed(h), false);
  assert.equal(ends(h.events)[0]?.type === "end" && ends(h.events)[0]?.status, "done");
});

test("the 32k limit keeps every result the model just asked for", async () => {
  const { calls, stream } = reading(4, 1);
  const { h } = setup(stream, "x".repeat(28_000));
  h.session.model = { ...haiku, context_length: 32_000, compact_at: 0.7 };
  system_of(h, 26_000);
  await run_turn_loop(h.session, h.messages);
  const work = calls.filter((call) => !is_note_call(call.request)).slice(1);
  assert.equal(work.length, 4);
  assert.equal(work.every((call) => outputs(call.messages).at(-1) !== removed_output_stub), true);
  assert.equal(trimmed(h), false);
});

test("a request above the model's real window still loses its oldest outputs until it fits", async () => {
  const { calls, stream } = recording((request) => completed({ content: is_note_call(request) ? "TASK: t" : "fixed" }));
  const { h } = setup(stream, "ok");
  h.session.model = narrow;
  for (const id of ["c1", "c2", "c3"]) {
    h.messages.push({ role: "assistant", content: null, tool_calls: [{ id, type: "function", function: { name: "read_file", arguments: "{}" } }] }, { role: "tool", tool_call_id: id, content: "x".repeat(240_000) });
  }
  await run_turn_loop(h.session, h.messages);
  assert.deepEqual(outputs((calls[0] as (typeof calls)[0]).messages).map((text) => text === removed_output_stub), [true, false, false]);
  assert.ok(calls.every((call) => sent_estimate(call.messages, call.request.tools, narrow) <= narrow.window));
});

test("close to the compaction point of a chosen limit a round still asks for the model's full output", async () => {
  const { calls, stream } = reading(0, 0);
  const { h } = setup(stream, "ok");
  h.session.model = haiku;
  system_of(h, 91_000);
  await run_turn_loop(h.session, h.messages);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.request.max_tokens, 128_000);
});

const history = (tokens: number): ApiMessage[] => [{ role: "user", content: "x".repeat(tokens * 4) }];

test("once the provider counted the prompt, 95 percent of the real window leaves room for an answer and the request still fits", () => {
  for (const [counted_tokens, added] of [[930_000, 10_000], [945_000, 4_000], [949_000, 200]] as const) {
    const calibration = { prompt_tokens: Math.round(counted_tokens * 1.3), estimate: counted_tokens };
    const scaled = { ...opus, context_length: 1_300_000 };
    const estimate = counted_tokens + added;
    const used = measure_request(history(estimate), [], scaled, calibration);
    assert.equal(compaction_due(used, 0, scaled), false);
    const budget = Number(budget_for_estimate(estimate, scaled, calibration));
    assert.ok(budget >= 25_000, `${budget} at ${used}`);
    const denser = calibration.prompt_tokens + added * 1.3 * 2;
    assert.ok(denser + budget <= scaled.context_length, `${denser} + ${budget}`);
  }
});

test("a prompt that changed much since the provider counted it keeps the wide margin", () => {
  const ling = { ...model, context_length: 262_144, max_output: 235_929 };
  const calibration = { prompt_tokens: 230_000, estimate: 200_000 };
  const used = Math.ceil(60_000 * 1.15);
  assert.equal(budget_for_estimate(60_000, ling, calibration), ling.context_length - Math.ceil(used * 1.05));
  assert.equal(budget_for_estimate(60_000, ling, null), ling.context_length - 63_000);
});

test("a prompt the provider has not counted yet leaves room for twice its estimate", () => {
  for (const [entry, estimate] of [[deepseek, 600_000], [deepseek, 486_000], [deepseek, 450_000], [minimax, 450_000], [minimax, 340_000], [haiku, 94_000]] as const) {
    for (const ratio of [1, 1.1, 1.5, 2]) {
      const sent = Math.ceil(estimate * ratio) + (budget_for_estimate(estimate, entry, null) ?? 0);
      assert.ok(estimate * ratio > entry.window || sent <= entry.window, `${estimate} x ${ratio} sends ${sent}`);
    }
  }
  assert.equal(budget_for_estimate(94_000, haiku, null), 128_000);
});

test("a chosen limit never leaves less output room than the limit itself would", () => {
  const entry = { ...model, context_length: 400_000, max_output: 400_000, window: 500_000 };
  assert.equal(budget_for_estimate(200_000, entry, null), 400_000 - 210_000);
  assert.equal(budget_for_estimate(50_000, entry, { prompt_tokens: 380_000, estimate: 380_000 }), 500_000 - 51_000 - 50_000);
});

const strict = (window: number, ratio: number) =>
  recording((request) => {
    const usage = counted(request, ratio);
    const sent = usage.prompt_tokens + (request.max_tokens ?? 0);
    if (sent > window) {
      throw new ModelError("context_limit", `maximum context length is ${window} tokens, requested ${sent}`, 400);
    }
    return completed({ content: is_note_call(request) ? "TASK: t" : "fixed", usage });
  });

const written_files = (h: ReturnType<typeof setup>["h"], entry: WindowedModel, tokens: number) => {
  h.session.model = entry;
  for (let index = 0; index < 10; index += 1) {
    h.messages.push(
      { role: "assistant", content: null, tool_calls: [{ id: `w${index}`, type: "function", function: { name: "write_file", arguments: JSON.stringify({ text: "x".repeat(tokens * 0.4) }) } }] },
      { role: "tool", tool_call_id: `w${index}`, content: "written" },
    );
  }
};

test("a long chat the provider has not counted yet still runs and compacts after a model switch", async () => {
  for (const [entry, tokens, ratio, run] of [
    [deepseek, 450_000, 1.5, run_turn_loop],
    [minimax, 340_000, 1.45, run_turn_loop],
    [deepseek, 600_000, 1.1, run_turn_loop],
    [minimax, 450_000, 1.1, run_turn_loop],
    [deepseek, 600_000, 1.1, run_compaction_turn],
  ] as const) {
    const { calls, stream } = strict(entry.window, ratio);
    const { h } = setup(stream, "ok");
    written_files(h, entry, tokens);
    await run(h.session, h.messages);
    const [end] = ends(h.events);
    assert.equal(end?.type === "end" && end.status, "done", `${tokens} x ${ratio}: ${calls.map((call) => call.request.max_tokens)}`);
  }
});

const refused_notes = (parallel: number) => {
  const work = reading(1, parallel);
  return recording((request) => {
    if (is_note_call(request)) {
      throw new ModelError("policy", "refused", 403);
    }
    return work.stream(request, { on_text() {}, on_reasoning() {}, on_tool_draft() {}, on_retry() {} }, new AbortController().signal);
  });
};

test("after a failed compaction the results the model just asked for still reach it", async () => {
  const { calls, stream } = refused_notes(3);
  const { h } = setup(stream, "x".repeat(99_000));
  h.session.model = haiku;
  system_of(h, 26_000);
  await run_turn_loop(h.session, h.messages);
  assert.ok(calls.some((call) => is_note_call(call.request)));
  assert.equal(outputs((calls.at(-1) as (typeof calls)[0]).messages).filter((text) => text.startsWith("x")).length, 3);
  assert.equal(trimmed(h), false);
});

test("after a failed compaction the oldest results go once the request nears the real window", async () => {
  const { calls, stream } = refused_notes(6);
  const { h } = setup(stream, "x".repeat(99_000));
  h.session.model = narrow;
  await run_turn_loop(h.session, h.messages);
  const last = calls.at(-1) as (typeof calls)[0];
  assert.deepEqual(outputs(last.messages).map((text) => text === trimmed_stub), [true, false, false, false, false, false]);
  assert.ok(sent_estimate(last.messages, last.request.tools, narrow) <= narrow.window);
  assert.equal(trimmed(h), true);
});

test("after a failed compaction the context stays near the chosen limit over many rounds", async () => {
  const work = reading(14, 1);
  const { calls, stream } = recording((request) => {
    if (is_note_call(request)) {
      throw new ModelError("policy", "refused", 403);
    }
    return work.stream(request, { on_text() {}, on_reasoning() {}, on_tool_draft() {}, on_retry() {} }, new AbortController().signal);
  });
  const { h } = setup(stream, "x".repeat(60_000));
  h.session.model = haiku;
  await run_turn_loop(h.session, h.messages);
  const sent = calls.filter((call) => !is_note_call(call.request));
  assert.equal(sent.length, 15);
  assert.ok(sent.every((call) => sent_estimate(call.messages, call.request.tools, haiku) <= haiku.context_length));
  assert.ok(sent.slice(1).every((call) => outputs(call.messages).at(-1)?.startsWith("x")));
  assert.equal(trimmed(h), true);
});

const electron_stub =
  "export const app = { getAppPath: () => process.cwd(), getPath: () => process.cwd() }; export const ipcMain = { handle() {}, on() {} }; export const Menu = {}; export const BrowserWindow = class {}; export const shell = {}; export const nativeImage = {}; export const safeStorage = {};";

const main_stubs: Plugin = {
  name: "main-stubs",
  setup(builder) {
    builder.onResolve({ filter: /^electron$/ }, () => ({ path: "electron", namespace: "stub" }));
    builder.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: electron_stub, loader: "js" }));
  },
};

test("a turn knows the model's real window next to the limit the user or the catalog sets", async () => {
  const bundle_url = pathToFileURL(path.join(process.cwd(), "tests", "turn-context-limit.bundle.js")).href;
  const built = await build({
    stdin: { contents: 'export { agent_models, turn_model } from "./electron/turn/request.ts"; export { init_settings, update_settings } from "./electron/settings/store.ts";', resolveDir: process.cwd(), loader: "ts" },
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
  const main = await import("data:text/javascript;base64," + Buffer.from(built.outputFiles[0].contents).toString("base64"));
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "vx-tmp-context-limit-"));
  try {
    await main.init_settings({
      files: { settings: path.join(root, "settings.json"), secrets: path.join(root, "secrets.json"), legacy_settings: path.join(root, "legacy.json") },
      codec: { available: () => true, encrypt: (plain: string) => plain, decrypt: (cipher: string) => cipher },
      on_change: () => undefined,
    });
    const room = async (choice: ModelChoice, estimate: number) => {
      const entry: ModelEntry = await main.turn_model(choice);
      return { limit: entry.context_length, output: budget_for_estimate(estimate, entry, null) };
    };
    assert.deepEqual(await room({ model: "anthropic/claude-haiku-5.5", effort: "", pro: false }, 94_000), { limit: 100_000, output: 128_000 });
    assert.deepEqual(await room({ model: "deepseek/deepseek-v4.1-flash-1214", effort: "", pro: false, tier: "fast" }, 486_000), { limit: 512_000, output: 1_048_576 - 495_720 - 486_000 });
    const agent_entry = (await main.agent_models()).find((entry: WindowedModel) => entry.id === "anthropic/claude-haiku-5.5");
    assert.deepEqual([agent_entry?.context_length, agent_entry?.window], [100_000, 1_000_000]);
    await main.update_settings({ model_context: { "openai/gpt-6-luna": { limit: 32_000, compact_percent: 80 } } });
    assert.deepEqual(await room({ model: "openai/gpt-6-luna", effort: "", pro: true }, 30_000), { limit: 32_000, output: 128_000 });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
