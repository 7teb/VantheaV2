import assert from "node:assert/strict";
import { test } from "node:test";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type { SteerMessage } from "../shared/chat.ts";
import type { ApiMessage } from "../electron/model/types.ts";
import type { TurnSession } from "../electron/turn/session.ts";
import { set_claude_runtime } from "../electron/claude/runtime.ts";
import { run_claude_turn } from "../electron/turn/claude/drive.ts";
import { claude_harness, ends, fake_runtime, make_tool, open_steps, transcript, until, type ClaudeHarness, type FakeQuery } from "./claude-turn-kit.ts";
import {
  assistant,
  block_stop,
  delta,
  error_result,
  init,
  json_delta,
  result,
  start,
  stop,
  synthetic,
  system,
  text_block,
  text_delta,
  text_response,
  thinking_block,
  thinking_delta,
  tool_block,
  tool_response,
  tool_use,
} from "./claude-frames.ts";

const read = () => make_tool("read", async () => ({ status: "done", text: "file text", view: null }));

const begin = async (over: Partial<TurnSession> = {}): Promise<{ query: FakeQuery; h: ClaudeHarness; done: Promise<void> }> => {
  const fake = fake_runtime();
  set_claude_runtime(fake.runtime);
  const h = claude_harness([read()], over);
  const done = run_claude_turn(h.session, h.input);
  const query = await fake.opened();
  query.send(init());
  return { query, h, done };
};

const run = async (...frames: SDKMessage[]): Promise<ClaudeHarness> => {
  const { query, h, done } = await begin();
  query.send(...frames, result());
  await done;
  return h;
};

const api_retry = (attempt: number) => system("api_retry", { attempt, max_retries: 10, retry_delay_ms: 500, error_status: null, error: "server_error" });

const partial = (id: string, text: string, index = 0) => [text_block(index), text_delta(index, text), assistant(id, [{ type: "text", text }], { aborted: true, uuid: `u-${id}-partial` })];

const written = (id: string, text: string, index = 0, over: Record<string, unknown> = {}) => [text_block(index), text_delta(index, text), assistant(id, [{ type: "text", text }], { uuid: `u-${id}-text-${index}`, ...over }), block_stop(index)];

const thought = (id: string, thinking: string, over: Record<string, unknown> = {}) => [thinking_block(0), thinking_delta(0, thinking), assistant(id, [{ type: "thinking", thinking }], { uuid: `u-${id}-thought`, ...over }), block_stop(0)];

const finish = (reason = "end_turn") => [delta(reason), stop()];

const steps = (h: ClaudeHarness) => transcript(h.events).steps.map((step) => ("text" in step ? `${step.kind}: ${step.text}` : `${step.kind}: ${step.kind === "tool" ? step.status : ""}`));

const answers = (h: ClaudeHarness): ApiMessage[] => h.api_messages.slice(2);

test("text that Claude Code kept from a broken response stays and the continuation follows it", async () => {
  const h = await run(start("m1"), ...partial("m1", "Step 1: open the config. Step 2: set the po"), stop(), start("m2"), ...written("m2", "rt to 8080. Step 3: restart."), ...finish());
  const whole = "Step 1: open the config. Step 2: set the port to 8080. Step 3: restart.";
  assert.deepEqual(steps(h), [`text: ${whole}`]);
  assert.deepEqual(answers(h), [{ role: "assistant", content: whole }]);
  assert.equal(h.events.some((event) => event.type === "retry"), false);
  assert.equal(transcript(h.events).status, "done");
});

test("a second break and a retry before the continuation keep every part once", async () => {
  const h = await run(start("m1"), ...partial("m1", "one "), api_retry(1), start("m2"), ...partial("m2", "two "), start("m3"), text_block(0), text_delta(0, "lost"), api_retry(1), start("m4"), ...written("m4", "three"), ...finish());
  assert.deepEqual(steps(h), ["text: one two three"]);
  assert.deepEqual(answers(h), [{ role: "assistant", content: "one two three" }]);
  const waits = h.events.flatMap((event) => (event.type === "retry" && event.wait_ms > 0 ? [event.round] : []));
  assert.deepEqual(waits, [1, 1]);
});

test("a thought between the two halves of a broken sentence moves in front of the whole text", async () => {
  const h = await run(start("m1"), ...thought("m1", "first thought"), ...partial("m1", "Half an ans", 1), start("m2"), ...thought("m2", "second thought"), ...written("m2", "wer.", 1), ...finish());
  assert.deepEqual(steps(h), ["reasoning: first thought\n\nsecond thought", "text: Half an answer."]);
  assert.deepEqual(answers(h), [{ role: "assistant", content: "Half an answer.", reasoning: "first thought\n\nsecond thought" }]);
});

test("a thought after a finished paragraph stays between the two paragraphs", async () => {
  const h = await run(start("m1"), ...thought("m1", "first thought"), ...written("m1", "First paragraph.", 1), start("m2"), ...thought("m2", "second thought"), ...written("m2", "Second paragraph.", 1), ...finish());
  assert.deepEqual(steps(h), ["reasoning: first thought", "text: First paragraph.", "reasoning: second thought", "text: \n\nSecond paragraph."]);
});

test("a finished text stays when the call after it breaks off, and the half written call goes", async () => {
  const { query, h, done } = await begin();
  query.send(start("m1"), ...written("m1", "I will read the file."), tool_block(1, "half", "read"), json_delta(1, '{"pa'));
  await until(() => h.events.some((event) => event.type === "tool_draft"), "the draft");
  query.send(stop(), ...tool_response("m2", [{ id: "tu-1", name: "read", input: {} }]));
  assert.equal((await query.call("read", {}, "tu-1")).text, "file text");
  query.send(...text_response("m3", "Read."), result());
  await done;
  assert.deepEqual(steps(h), ["text: I will read the file.", "tool: done", "text: Read."]);
  assert.deepEqual(open_steps(h.events), []);
  const [asked, reply, answer] = answers(h);
  assert.ok(asked?.role === "assistant" && asked.tool_calls?.length === 1 && asked.content === "I will read the file.");
  assert.ok(reply?.role === "tool" && reply.tool_call_id === asked.tool_calls[0]?.id);
  assert.deepEqual(answer, { role: "assistant", content: "Read." });
});

test("a paragraph that Claude Code threw away is not shown twice after the finished one", async () => {
  const h = await run(start("m1"), ...written("m1", "First paragraph."), text_block(1), text_delta(1, "Second para"), stop(), start("m2"), ...written("m2", "Second paragraph."), ...finish());
  assert.deepEqual(steps(h), ["text: First paragraph.\n\nSecond paragraph."]);
  assert.deepEqual(answers(h), [{ role: "assistant", content: "First paragraph.\n\nSecond paragraph." }]);
});

test("text next to a finished call stays when the request after the call is retried", async () => {
  const { query, h, done } = await begin();
  query.send(start("m1"), ...written("m1", "Reading it now."), tool_block(1, "tu-1", "read"), json_delta(1, "{}"), assistant("m1", [tool_use("tu-1", "read", {})]), block_stop(1), stop());
  await query.call("read", {}, "tu-1");
  query.send(api_retry(1), ...text_response("m2", "Read."), result());
  await done;
  assert.deepEqual(steps(h), ["text: Reading it now.", "tool: done", "text: Read."]);
});

test("a partial text that Claude Code keeps after its retries failed comes back", async () => {
  const h = await run(start("m1"), text_block(0), text_delta(0, "Half an ans"), api_retry(1), start("m1b"), text_block(0), text_delta(0, "Ha"), api_retry(2), assistant("m1", [{ type: "text", text: "Half an ans" }], { aborted: true }), start("m2"), ...written("m2", "wer."), ...finish());
  assert.deepEqual(steps(h), ["text: Half an answer."]);
  assert.deepEqual(answers(h), [{ role: "assistant", content: "Half an answer." }]);
});

test("the kept part stays when Claude Code gives up after its continuations", async () => {
  const { query, h, done } = await begin();
  query.send(start("m1"), ...partial("m1", "Half an ans"), stop(), start("m2"), ...partial("m2", "wer"), stop(), synthetic("API Error: Connection lost mid-response.", "server_error"), error_result({ errors: ["API Error: Connection lost mid-response."] }));
  await done;
  assert.deepEqual(steps(h), ["text: Half an answer"]);
  assert.deepEqual(answers(h), [{ role: "assistant", content: "Half an answer" }]);
  assert.equal(ends(h.events)[0]?.type === "end" && ends(h.events)[0]?.status, "interrupted");
});

test("a response that starts over before any text was finished replaces the old text", async () => {
  for (const between of [[], [api_retry(1)], [stop()]]) {
    const h = await run(start("m1"), ...thought("m1", "old thought"), text_block(1), text_delta(1, "Old te"), ...between, start("m2"), ...thought("m2", "new thought"), ...written("m2", "New text", 1), ...finish());
    assert.deepEqual(steps(h), ["reasoning: new thought", "text: New text"]);
    assert.deepEqual(answers(h), [{ role: "assistant", content: "New text", reasoning: "new thought" }]);
    assert.equal(h.events.filter((event) => event.type === "retry").length, 1);
  }
});

test("a whole answer that arrives without a stream replaces the broken one", async () => {
  const h = await run(start("m1"), text_block(0), text_delta(0, "The whole ans"), stop(), assistant("m2", [{ type: "text", text: "The whole answer" }]));
  assert.deepEqual(steps(h), ["text: The whole answer"]);
  assert.deepEqual(answers(h), [{ role: "assistant", content: "The whole answer" }]);
});

test("a replacement that names the dropped response keeps its own text and only the old one goes", async () => {
  const { query, h, done } = await begin();
  query.send(start("m1"), ...written("m1", "Old first part"), tool_block(1, "bad", "read"), json_delta(1, '{"pa'), stop(), start("m2"), text_block(0), text_delta(0, "The whole"), text_delta(0, " answer"));
  await until(() => JSON.stringify(h.events).includes(" answer"), "the new text");
  query.send(assistant("m2", [{ type: "text", text: "The whole answer" }], { supersedes: ["u-m1-text-0"] }), block_stop(0), ...finish(), result());
  await done;
  assert.deepEqual(steps(h), ["text: The whole answer"]);
  assert.deepEqual(answers(h), [{ role: "assistant", content: "The whole answer" }]);
  assert.equal(transcript(h.events).status, "done");
});

test("a replacement that begins with a thought keeps the thought", async () => {
  for (const old of [thought("m1", "old thought"), [...thought("m1", "old thought"), ...written("m1", "Old text", 1)]]) {
    const names = old.flatMap((frame) => (frame.type === "assistant" ? [frame.uuid] : []));
    const h = await run(start("m1"), ...old, start("m2"), ...thought("m2", "new thought", { supersedes: names }), ...written("m2", "New text", 1), ...finish());
    assert.deepEqual(steps(h), ["reasoning: new thought", "text: New text"]);
    assert.deepEqual(answers(h), [{ role: "assistant", content: "New text", reasoning: "new thought" }]);
  }
});

test("a replacement of a kept part that brings its own call keeps call and result", async () => {
  const { query, h, done } = await begin();
  query.send(
    start("m1"),
    ...partial("m1", "Old ha"),
    start("m2"),
    ...written("m2", "Reading.", 0, { supersedes: ["u-m1-partial"] }),
    tool_block(1, "tu-1", "read"),
    json_delta(1, "{}"),
    assistant("m2", [tool_use("tu-1", "read", {})]),
    block_stop(1),
    ...finish("tool_use"),
  );
  await query.call("read", {}, "tu-1");
  query.send(...text_response("m3", "Read."), result());
  await done;
  assert.deepEqual(steps(h), ["text: Reading.", "tool: done", "text: Read."]);
  assert.deepEqual(answers(h).map((message) => message.role), ["assistant", "tool", "assistant"]);
});

test("an answer that arrived without a stream stays when a steer starts the next response", async () => {
  const steers: SteerMessage[] = [{ id: "steer-1", text: "And the tests?", at: 5, attachments: [] }];
  let open = false;
  const { query, h, done } = await begin({ steers: { next: () => (open ? (steers[0] ?? null) : null), noted: async () => [], take: () => void steers.shift() } });
  await query.next_push();
  open = true;
  query.send(assistant("m1", [{ type: "text", text: "The code is fine." }]), result());
  const pushed = await query.next_push();
  query.send(start("m2", {}, [pushed.uuid ?? ""]), ...written("m2", "The tests too."), ...finish(), result());
  await done;
  assert.deepEqual(steps(h), ["text: The code is fine.", "steer: And the tests?", "text: The tests too."]);
});

const half_write = (call: string, index = 1) => [tool_block(index, call, "write_file"), json_delta(index, '{"path":"a.txt","content":"line one\\n'), json_delta(index, "line two\\nline three")];

const drafts = (h: ClaudeHarness) => open_steps(h.events).filter((step) => step.kind === "tool" && step.status === "drafting");

test("a half written file does not come back while the continuation streams", async () => {
  const { query, h, done } = await begin();
  query.send(start("m1"), ...written("m1", "I write the file now."), ...half_write("half"));
  await until(() => drafts(h).length === 1, "the draft");
  query.send(start("m2"), text_block(0), text_delta(0, "Trying "), text_delta(0, "again"));
  await until(() => JSON.stringify(h.events).includes("again"), "the continuation");
  assert.deepEqual(steps(h), ["text: I write the file now.\n\nTrying again"]);
  query.send(assistant("m2", [{ type: "text", text: "Trying again" }]), block_stop(0), ...finish(), result());
  await done;
  assert.deepEqual(steps(h), ["text: I write the file now.\n\nTrying again"]);
  assert.deepEqual(answers(h), [{ role: "assistant", content: "I write the file now.\n\nTrying again" }]);
});

test("a half written file goes while Claude Code waits for a retry, and the next one is drafted anew", async () => {
  const { query, h, done } = await begin();
  query.send(start("m1"), ...written("m1", "I write the file now."), ...half_write("half"));
  await until(() => drafts(h).length === 1, "the draft");
  query.send(api_retry(1), api_retry(2));
  await until(() => h.events.filter((event) => event.type === "retry").length === 2, "the retries");
  assert.deepEqual(steps(h), ["text: I write the file now."]);
  assert.equal(transcript(h.events).retry?.attempt, 2);
  query.send(start("m2"), ...half_write("again", 0));
  await until(() => drafts(h).length === 1, "the new draft");
  query.send(result());
  await done;
});

test("a replacement of a finished continuation leaves the kept part before it", async () => {
  const old = [start("m1"), ...thought("m1", "first thought"), ...partial("m1", "Half an ans", 1), start("m2"), ...written("m2", "wer. Now the call."), ...finish("tool_use")];
  const text = "wer. All good.";
  for (const replacement of [[start("m3"), ...written("m3", text, 0, { supersedes: ["u-m2-text-0"] }), ...finish()], [assistant("m3", [{ type: "text", text }], { supersedes: ["u-m2-text-0"] })]]) {
    const h = await run(...old, ...replacement);
    assert.deepEqual(steps(h), ["reasoning: first thought", "text: Half an answer. All good."]);
    assert.deepEqual(answers(h), [{ role: "assistant", content: "Half an answer. All good.", reasoning: "first thought" }]);
  }
});

test("a replacement that names every part of a finished answer leaves only itself", async () => {
  const h = await run(start("m1"), ...partial("m1", "Half an ans"), start("m2"), ...written("m2", "wer."), ...finish(), start("m3"), ...written("m3", "Whole.", 0, { supersedes: ["u-m1-partial", "u-m2-text-0"] }), ...finish());
  assert.deepEqual(steps(h), ["text: Whole."]);
  assert.deepEqual(answers(h), [{ role: "assistant", content: "Whole." }]);
});

const note_response = (id: string, note: string, text = "") => [
  start(id),
  ...thought(id, note),
  ...(text ? written(id, text, 1) : []),
  tool_block(2, "tu-1", "read"),
  json_delta(2, "{}"),
  assistant(id, [tool_use("tu-1", "read", {})]),
  block_stop(2),
  delta("tool_use", { output_tokens_details: { thinking_tokens: 0 } }),
  stop(),
];

const run_note = async (...frames: SDKMessage[]): Promise<ClaudeHarness> => {
  const { query, h, done } = await begin();
  query.send(...frames);
  await query.call("read", {}, "tu-1");
  query.send(...text_response("m3", "Done."), result());
  await done;
  return h;
};

test("a message to the user inside a thinking block is shown as text behind the kept text", async () => {
  const cut = [start("m1"), ...written("m1", "I read the file."), ...half_write("half"), stop()];
  const alone = await run_note(...cut, ...note_response("m2", "Now I look at the parser."));
  assert.deepEqual(steps(alone), ["text: I read the file.", "text: Now I look at the parser.", "tool: done", "text: Done."]);
  assert.equal(answers(alone)[0]?.content, "I read the file.\n\nNow I look at the parser.");
  const followed = await run_note(...cut, ...note_response("m2", "Now I look at the parser.", "It is small."));
  assert.equal(answers(followed)[0]?.content, "I read the file.\n\nNow I look at the parser.\n\nIt is small.");
});

test("a thought stays a thought when the kept part has one or its sentence goes on, and when no call follows", async () => {
  const thinking = await run_note(start("m1"), ...thought("m1", "first thought"), ...written("m1", "I read the file.", 1), stop(), ...note_response("m2", "second thought"));
  assert.deepEqual(steps(thinking).slice(0, 3), ["reasoning: first thought", "text: I read the file.", "reasoning: second thought"]);
  const broken = await run_note(start("m1"), ...partial("m1", "I read the fi"), stop(), ...note_response("m2", "going on", "le."));
  assert.equal(answers(broken)[0]?.content, "I read the file.");
  const final = await run(start("m1"), ...written("m1", "I read the file."), ...half_write("half"), stop(), start("m2"), ...thought("m2", "no call now"), ...written("m2", "All fine.", 1), delta("end_turn", { output_tokens_details: { thinking_tokens: 0 } }), stop());
  assert.deepEqual(steps(final), ["text: I read the file.", "reasoning: no call now", "text: \n\nAll fine."]);
});
