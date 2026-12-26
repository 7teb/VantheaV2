import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";
import type { SDKControlGetUsageResponse } from "@anthropic-ai/claude-agent-sdk";
import type { Settings } from "../shared/settings.ts";
import { claude_runtime, set_claude_runtime, type ClaudeQuery, type ClaudeQueryInput } from "../electron/claude/runtime.ts";
import { plan_usage } from "../electron/claude/usage.ts";
import { claude_usage_tool, usage_text } from "../electron/tools/meta/claude-usage.ts";
import type { ToolContext } from "../electron/tools/types.ts";
import { claude_model } from "./claude-turn-kit.ts";

const unwired = claude_runtime();

const session = { utilization: 67, utilization_precise: 66.5, resets_at: "2026-12-23T17:50:00+00:00" };
const week = { utilization: 13, utilization_precise: 12.1, resets_at: "2026-12-23T20:00:00+00:00" };
const fable = { display_name: "Fable", utilization: 5, resets_at: "2026-12-23T20:00:00+00:00" };

const answer = (rate_limits: unknown, available = true) => ({ subscription_type: "max", rate_limits_available: available, rate_limits, behaviors: null });

const full = answer({ five_hour: session, seven_day: week, seven_day_opus: null, seven_day_sonnet: null, model_scoped: [fable] });

type Opened = { input: ClaudeQueryInput; closed: number; exit: () => void };

const wire = (usage: () => Promise<unknown>): Opened => {
  let exit = () => {};
  const exited = new Promise<void>((resolve) => {
    exit = resolve;
  });
  const opened = { closed: 0, exit: () => exit() } as Opened;
  set_claude_runtime({
    ...unwired,
    open: (input) => {
      opened.input = input;
      return {
        usage: usage as () => Promise<SDKControlGetUsageResponse>,
        close: () => {
          opened.closed += 1;
          exit();
        },
        exited,
        stderr_tail: () => "boom",
      } as unknown as ClaudeQuery;
    },
  });
  return opened;
};

const context = (signal = new AbortController().signal) => ({ signal, project_root: "C:/project" }) as ToolContext;

const failed_run = async () => {
  const warned = mock.method(console, "warn", () => undefined);
  try {
    return await claude_usage_tool.execute(context(), {});
  } finally {
    warned.mock.restore();
  }
};

afterEach(() => set_claude_runtime(unwired));

test("claude_usage returns every reported limit, says it covers only the Claude plan and closes Claude Code", async () => {
  const opened = wire(async () => full);
  const result = await claude_usage_tool.execute(context(), {});
  const limits = [
    { window: "five_hours", model: null, used: 67, resets_at: session.resets_at },
    { window: "week", model: null, used: 13, resets_at: week.resets_at },
    { window: "week", model: "Fable", used: 5, resets_at: fable.resets_at },
  ];
  assert.equal(result.status, "done");
  assert.deepEqual(result.view, { kind: "claude_usage", limits });
  assert.match(result.text, /^Claude plan usage \(max\) at .+\n- 5-hour limit: 67% used, resets .+\n- Weekly limit for all models: 13% used, resets .+\n- Weekly limit for Fable only: 5% used, resets .+\nThese numbers cover only the user's Claude plan\. They do not apply to GPT models, .+ API prices/);
  assert.equal(opened.closed, 1);
  assert.equal(opened.input.options.persistSession, false);
  const { value, done } = await (opened.input.prompt as AsyncIterable<unknown>)[Symbol.asyncIterator]().next();
  assert.deepEqual([value, done], [undefined, true]);
});

test("a weekly model limit reported twice shows once, and limits without a percentage or a valid reset time are not invented", () => {
  const usage = plan_usage(answer({ five_hour: { utilization: null, resets_at: null }, seven_day: { utilization: 0, resets_at: "soon" }, seven_day_opus: week, seven_day_sonnet: session, model_scoped: [{ ...week, display_name: "Opus", utilization: 40 }] }));
  assert.deepEqual(usage.limits, [
    { window: "week", model: null, used: 0, resets_at: null },
    { window: "week", model: "Opus", used: 40, resets_at: week.resets_at },
    { window: "week", model: "Sonnet", used: 67, resets_at: session.resets_at },
  ]);
  assert.match(usage_text(usage, new Date()), /all models: 0% used, no reset time reported/);
});

test("claude_usage fails with the reason instead of numbers when Claude Code reports none", async () => {
  const cases: [unknown, RegExp][] = [
    [answer(null, false), /not signed in with a Claude subscription/],
    [answer(null), /could not load the plan usage from Anthropic/],
    [answer({ five_hour: null, seven_day: null }), /no usage limit with a percentage/],
    [{ limits: [] }, /in a format this version of the app does not know/],
  ];
  for (const [raw, reason] of cases) {
    const opened = wire(async () => raw);
    const result = await failed_run();
    assert.equal(result.status, "failed");
    assert.equal(result.view, null);
    assert.match(result.text, reason);
    assert.equal(opened.closed, 1);
  }
});

test("claude_usage does not hang when Claude Code ends without an answer or the turn is stopped", async () => {
  const dead = wire(() => new Promise(() => {}));
  const run = failed_run();
  dead.exit();
  assert.match((await run).text, /ended before it answered the usage request: boom/);
  const controller = new AbortController();
  const stopped = wire(() => new Promise(() => {}));
  const stopped_run = claude_usage_tool.execute(context(controller.signal), {});
  controller.abort(new Error("stopped by the user"));
  await assert.rejects(stopped_run, /stopped by the user/);
  assert.equal(stopped.closed, 1);
});

test("claude_usage is offered only while Claude models run on the Claude plan, whatever the chat model is", () => {
  const gpt = { ...claude_model, id: "openai/gpt-6.2-sol", claude_code: undefined };
  for (const model of [claude_model, gpt]) {
    assert.equal(claude_usage_tool.available({ claude_billing: "claude" } as Settings, model), true);
    assert.equal(claude_usage_tool.available({ claude_billing: "api" } as Settings, model), false);
  }
});
