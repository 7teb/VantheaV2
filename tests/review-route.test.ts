import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Options, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { review_target } from "../electron/billing/review.ts";
import { claude_complete } from "../electron/claude/complete.ts";
import { claude_runtime, set_claude_runtime, type ClaudeQuery, type ClaudeQueryInput } from "../electron/claude/runtime.ts";
import { parse_catalog, plan_eligible } from "../electron/model/catalog.ts";
import { read_catalog_source } from "../electron/model/catalog-source.ts";
import { default_settings, merge_settings, normalize_settings } from "../electron/settings/validate.ts";
import type { ModelEntry } from "../shared/models.ts";

const catalog = parse_catalog(await read_catalog_source(fileURLToPath(new URL("../config/models", import.meta.url))));

const [first_id = "", ...others] = catalog.review.models;

const serving_plan = (model: ModelEntry) => {
  if (plan_eligible(model)) {
    return "chatgpt";
  }
  return model.claude_code === undefined ? undefined : "claude";
};

test("every review model offers the plan that serves its route, and only that one", () => {
  for (const id of catalog.review.models) {
    const model = catalog.models.find((entry) => entry.id === id);
    assert.ok(model, id);
    assert.equal(catalog.review.plans[id], serving_plan(model), id);
  }
});

test("the review runs on the chosen model, falls back to the first listed one, and takes the plan only when asked", () => {
  assert.equal(review_target(catalog, { model: "", route: "api" }).model.id, first_id);
  assert.equal(review_target(catalog, { model: "missing/model", route: "plan" }).model.id, first_id);
  for (const id of catalog.review.models) {
    const api = review_target(catalog, { model: id, route: "api" });
    assert.deepEqual([api.model.id, api.via, api.effort], [id, "api", catalog.review.effort]);
    assert.equal(review_target(catalog, { model: id, route: "plan" }).via, catalog.review.plans[id] ?? "api");
  }
  assert.ok(others.some((id) => catalog.review.plans[id] === "claude"));
});

test("a stored setting without a review choice keeps an existing ChatGPT plan user on the plan, and patches keep the other half", () => {
  assert.deepEqual(normalize_settings({ billing: "chatgpt" }, default_settings()).review, { model: "", route: "plan" });
  assert.deepEqual(normalize_settings({ billing: "api" }, default_settings()).review, { model: "", route: "api" });
  assert.deepEqual(normalize_settings({ billing: "chatgpt", review: { model: "x/y", route: "api" } }, default_settings()).review, { model: "x/y", route: "api" });
  assert.deepEqual(normalize_settings({ review: { route: "cloud" } }, default_settings()).review, { model: "", route: "api" });
  const chosen = merge_settings(default_settings(), { review: { model: first_id, route: "plan" } });
  assert.deepEqual(merge_settings(chosen, { review: { route: "api" } }).review, { model: first_id, route: "api" });
  assert.deepEqual(merge_settings(chosen, { review: { model: "x/z" } }).review, { model: "x/z", route: "plan" });
});

const fake_query = (messages: SDKMessage[]): ClaudeQuery => ({
  async *[Symbol.asyncIterator]() {
    yield* messages;
  },
  interrupt: async () => undefined,
  close: () => undefined,
  account: async () => ({}),
  usage: async () => {
    throw new Error("the fake Claude Code reports no plan usage");
  },
  exited: Promise.resolve(),
  stderr_tail: () => "",
});

const with_runtime = async (messages: SDKMessage[], run: () => Promise<void>): Promise<ClaudeQueryInput[]> => {
  const previous = claude_runtime();
  const opened: ClaudeQueryInput[] = [];
  const open = (input: ClaudeQueryInput): ClaudeQuery => {
    opened.push(input);
    return fake_query(messages);
  };
  set_claude_runtime({ ...previous, open });
  try {
    await run();
  } finally {
    set_claude_runtime(previous);
  }
  return opened;
};

const usage = { input_tokens: 900, output_tokens: 40, cache_read_input_tokens: 300, cache_creation_input_tokens: 20 };

const result = (patch: Record<string, unknown>) => ({ type: "result", subtype: "success", is_error: false, result: "", usage, errors: [], ...patch }) as unknown as SDKMessage;

const request = { model: "claude-haiku-5-5", cwd: "D:/project", system: "judge", prompt: "action", schema: { type: "object", properties: { verdict: { type: "string" } } }, effort: "medium" as const };

test("a Claude plan completion is one tool-free Claude Code request with the schema as its output format, answered by the structured output", async () => {
  let reply = { text: "", usage: { input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0 } };
  const opened = await with_runtime([result({ structured_output: { verdict: "allow" } })], async () => {
    reply = await claude_complete(request, new AbortController().signal);
  });
  assert.deepEqual(reply, { text: '{"verdict":"allow"}', usage: { input_tokens: 900, output_tokens: 40, cache_read_tokens: 300, cache_write_tokens: 20 } });
  const options = opened[0]?.options as Options;
  assert.equal(opened[0]?.prompt, "action");
  assert.deepEqual([options.model, options.cwd, options.effort, options.tools, options.persistSession, options.settingSources], ["claude-haiku-5-5", "D:/project", "medium", [], false, []]);
  assert.deepEqual(options.outputFormat, { type: "json_schema", schema: request.schema });
  assert.deepEqual(options.systemPrompt, { type: "custom", prompt: "judge", snapshot: false });
});

test("a Claude plan completion without structured output fails with what Claude Code said", async () => {
  const synthetic = { type: "assistant", message: { model: "<synthetic>", content: [{ type: "text", text: "Not logged in" }] } } as unknown as SDKMessage;
  await with_runtime([synthetic, result({ is_error: true })], async () => {
    await assert.rejects(claude_complete(request, new AbortController().signal), /no structured output for the claude-haiku-5-5 request: Not logged in/);
  });
  await with_runtime([result({ subtype: "error_max_structured_output_retries", errors: ["schema mismatch"] })], async () => {
    await assert.rejects(claude_complete(request, new AbortController().signal), /error_max_structured_output_retries: schema mismatch/);
  });
  await with_runtime([], async () => {
    await assert.rejects(claude_complete(request, new AbortController().signal), /ended the claude-haiku-5-5 request without a result/);
  });
});

test("a Claude plan completion reports the reasoning part of its output", async () => {
  await with_runtime([result({ structured_output: {}, usage: { ...usage, output_tokens_details: { thinking_tokens: 25 } } })], async () => {
    const reply = await claude_complete(request, new AbortController().signal);
    assert.equal(reply.usage.reasoning_tokens, 25);
  });
});
