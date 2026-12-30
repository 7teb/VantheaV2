import assert from "node:assert/strict";
import { test } from "node:test";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { claude_complete } from "../electron/claude/complete.ts";
import { claude_runtime, set_claude_runtime, type ClaudeQuery } from "../electron/claude/runtime.ts";
import { ModelError } from "../electron/model/errors.ts";
import { ask_in_claude_fork } from "../electron/suggest/claude.ts";
import { init, rate_limit, result, text_response } from "./claude-frames.ts";
import { claude_harness } from "./claude-turn-kit.ts";

const answered_with = async (messages: SDKMessage[], ask: () => Promise<unknown>): Promise<{ closed: boolean }> => {
  const previous = claude_runtime();
  const state = { closed: false };
  const open = (): ClaudeQuery => ({
    async *[Symbol.asyncIterator]() {
      yield* messages;
    },
    interrupt: async () => undefined,
    close: () => {
      state.closed = true;
    },
    account: async () => ({}),
    usage: async () => {
      throw new Error("the fake Claude Code reports no plan usage");
    },
    exited: Promise.resolve(),
    stderr_tail: () => "",
  });
  set_claude_runtime({ ...previous, open });
  try {
    await ask();
  } finally {
    set_claude_runtime(previous);
  }
  return state;
};

const review = () =>
  claude_complete({ model: "claude-haiku-5-5", cwd: "C:/project", system: "judge", prompt: "action", schema: { type: "object" }, effort: "medium" }, new AbortController().signal);

const suggestion = () =>
  ask_in_claude_fork(claude_harness([]).session, [{ role: "system", content: "main" }], { session_id: "sess-main", cwd: "C:/project" }, "next?", new AbortController().signal);

const answer = result({ result: "Fix it.", structured_output: { verdict: "allow" } });

const is_limit = (error: unknown) => error instanceof ModelError && error.kind === "claude_limit";

const extra_usage: SDKMessage[] = [
  rate_limit({ status: "rejected", rateLimitType: "five_hour", isUsingOverage: true }),
  rate_limit({ status: "allowed", overageInUse: true }),
];

test("a review and a suggestion stop when Claude Code would go on with extra usage credits", async () => {
  for (const ask of [review, suggestion]) {
    for (const event of extra_usage) {
      const messages = [init("sess-side"), event, ...text_response("m1", "Fix it."), answer];
      const query = await answered_with(messages, () => assert.rejects(ask(), is_limit));
      assert.equal(query.closed, true);
    }
  }
});

test("a rate limit event inside the plan leaves a review and a suggestion running", async () => {
  const messages = [init("sess-side"), rate_limit({ status: "allowed_warning", rateLimitType: "five_hour" }), ...text_response("m1", "Fix it."), answer];
  for (const ask of [review, suggestion]) {
    await answered_with(messages, ask);
  }
});
