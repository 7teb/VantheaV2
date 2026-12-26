import assert from "node:assert/strict";
import { test } from "node:test";
import { claude_runtime, set_claude_runtime } from "../electron/claude/runtime.ts";
import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { fork_of } from "../electron/agents/fork.ts";
import { removed_output_stub } from "../electron/context/window.ts";
import type { ApiMessage } from "../electron/model/types.ts";
import type { SentRequest } from "../electron/tools/types.ts";
import { run_claude_turn } from "../electron/turn/claude/drive.ts";
import { handoff_header, reported_tokens } from "../electron/turn/claude/handoff.ts";
import { error_result, init, result, synthetic, text_response, tool_response } from "./claude-frames.ts";
import { claude_harness, claude_model, ends, fake_runtime, make_tool, type FakeRuntime } from "./claude-turn-kit.ts";

const with_runtime = async (body: (fake: FakeRuntime) => Promise<void>) => {
  const previous = claude_runtime();
  const fake = fake_runtime();
  set_claude_runtime(fake.runtime);
  try {
    await body(fake);
  } finally {
    set_claude_runtime(previous);
  }
};

const block_texts = (message: SDKUserMessage): string[] => {
  const content = message.message.content;
  return typeof content === "string" ? [content] : content.flatMap((block) => (block.type === "text" ? [block.text] : []));
};

const reads = (sizes: number[]): ApiMessage[] =>
  sizes.flatMap((size, index): ApiMessage[] => [
    { role: "assistant", content: null, tool_calls: [{ id: `call_${index}`, type: "function", function: { name: "read_file", arguments: "{}" } }] },
    { role: "tool", tool_call_id: `call_${index}`, content: `result ${index} ${"7".repeat(size)}` },
  ]);

const history = (sizes: number[]): ApiMessage[] => [
  { role: "system", content: "main system" },
  { role: "user", content: "earlier question" },
  ...reads(sizes),
  { role: "user", content: "copied note" },
  { role: "user", content: "own task" },
];

const source = { session_id: "sess-main", cwd: "C:/project" };

test("a tool call sees the Claude Code session its turn runs in, and a fork of that request keeps it", async () => {
  await with_runtime(async (fake) => {
    let seen: SentRequest | null = null;
    const h = claude_harness([make_tool("read", async ({ ctx }) => {
      seen = ctx.request();
      return { status: "done", text: "ok", view: null };
    })]);
    const turn = run_claude_turn(h.session, h.input);
    const query = await fake.opened();
    query.send(init("sess-main"), ...tool_response("m1", [{ id: "toolu_1", name: "read", input: {} }]));
    await query.call("read", {}, "toolu_1");
    query.send(...text_response("m2", "done"), result());
    await turn;
    assert.ok(seen);
    assert.deepEqual((seen as SentRequest).claude_session, source);
    assert.deepEqual(fork_of(seen).claude_session, source);
  });
});

test("a forked agent continues the parent's session under its own id and gets only the note and its task", async () => {
  await with_runtime(async (fake) => {
    const h = claude_harness([], {}, { api_messages: history([40]), fresh_count: 2, fork: source });
    const turn = run_claude_turn(h.session, h.input);
    const query = await fake.opened();
    assert.equal(query.options.resume, "sess-main");
    assert.equal(query.options.forkSession, true);
    assert.notEqual(query.options.sessionId, "sess-main");
    assert.deepEqual(block_texts(await query.next_push()), ["copied note", "own task"]);
    query.send(init("sess-agent"), ...text_response("m1", "done"), result());
    await turn;
    assert.deepEqual(h.saved, [{ session_id: "sess-agent", cwd: "C:/project", through_message_id: "turn-1" }]);
    assert.deepEqual(fake.deleted, []);
  });
});

test("a parent session that cannot be forked is left alone and the agent gets the copy as text", async () => {
  await with_runtime(async (fake) => {
    const h = claude_harness([], {}, { api_messages: history([40]), fresh_count: 2, fork: source });
    const turn = run_claude_turn(h.session, h.input);
    (await fake.opened()).send(error_result({ errors: ["No conversation found with session ID: sess-main"] }));
    const second = await fake.opened(2);
    assert.equal(second.options.resume, undefined);
    assert.equal(second.options.forkSession, undefined);
    const texts = block_texts(await second.next_push());
    assert.ok(texts[0]?.startsWith(handoff_header));
    assert.deepEqual(texts.slice(1), ["copied note", "own task"]);
    second.send(init("sess-agent"), ...text_response("m1", "done"), result());
    await turn;
    assert.deepEqual(fake.deleted, []);
    assert.equal(ends(h.events)[0]?.status, "done");
  });
});

const refusal = "Prompt is too long · the request is ~1,117,787 tokens (limit 1000000) but this conversation is only ~589597 tokens";

test("a text copy Claude refuses as too long is cut by the real token count and sent again", async () => {
  await with_runtime(async (fake) => {
    const h = claude_harness([], {}, { api_messages: history([800_000, 800_000, 700_000]), fresh_count: 2 });
    const turn = run_claude_turn(h.session, h.input);
    const first = await fake.opened();
    assert.equal(block_texts(await first.next_push())[0]?.includes(removed_output_stub), false);
    first.send(init("sess-refused"), synthetic(refusal, "invalid_request"), result({ is_error: true, result: refusal, terminal_reason: "prompt_too_long" }));
    const second = await fake.opened(2);
    const copy = block_texts(await second.next_push())[0] ?? "";
    assert.ok(copy.includes(`TOOL RESULT read_file: ${removed_output_stub}`));
    assert.equal(copy.includes("result 0 7"), false);
    assert.ok(copy.includes("result 2 7"), "the newest result stays");
    second.send(init("sess-agent"), ...text_response("m1", "done"), result());
    await turn;
    assert.deepEqual(fake.deleted, [{ session_id: "sess-refused", cwd: "C:/project" }]);
    assert.equal(h.saved.at(-1)?.session_id, "sess-agent");
    assert.deepEqual(ends(h.events).map((event) => event.status), ["done"]);
  });
});

test("a refused text copy without anything left to cut ends the turn with the context error", async () => {
  await with_runtime(async (fake) => {
    const h = claude_harness([], { model: claude_model }, { api_messages: history([]), fresh_count: 2 });
    const turn = run_claude_turn(h.session, h.input);
    (await fake.opened()).send(init(), synthetic(refusal, "invalid_request"), result({ is_error: true, result: refusal, terminal_reason: "prompt_too_long" }));
    await turn;
    assert.equal(fake.queries.length, 1);
    assert.equal(ends(h.events)[0]?.error?.kind, "context_limit");
  });
});

test("the real token count is read from both forms of the error", () => {
  assert.equal(reported_tokens(refusal), 1_117_787);
  assert.equal(reported_tokens("prompt is too long: 1200000 tokens > 1000000 maximum"), 1_200_000);
  assert.equal(reported_tokens("Prompt is too long"), null);
});
