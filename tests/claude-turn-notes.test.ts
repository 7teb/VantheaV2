import assert from "node:assert/strict";
import { test } from "node:test";
import { set_claude_runtime } from "../electron/claude/runtime.ts";
import { run_claude_turn } from "../electron/turn/claude/drive.ts";
import { assistant, block_stop, delta, init, json_delta, result, start, stop, text_response, thinking_block, thinking_delta, tool_block, tool_use, type Content } from "./claude-frames.ts";
import { claude_harness, fake_runtime, make_tool, transcript } from "./claude-turn-kit.ts";

const thought = "Weighing why the older model was picked for the helper.\n\n";

const note = "I went with the older model because your list names it. New helpers will use the newer one.\n\n";

const thinking = (text: string): Content => ({ type: "thinking", thinking: text });

const begin = async () => {
  const fake = fake_runtime();
  set_claude_runtime(fake.runtime);
  const h = claude_harness([make_tool("read", async () => ({ status: "done", text: "file text", view: null }))]);
  const done = run_claude_turn(h.session, h.input);
  return { query: await fake.opened(), h, done };
};

const thinking_frames = (index: number, text: string) => [thinking_block(index), thinking_delta(index, text), assistant("m1", [thinking(text)], { uuid: `u-think-${index}` }), block_stop(index)];

const call_frames = (index: number, id: string) => [tool_block(index, id, "read"), json_delta(index, "{}"), assistant("m1", [tool_use(id, "read", {})], { uuid: `u-${id}` }), block_stop(index)];

const said = (h: ReturnType<typeof claude_harness>) =>
  transcript(h.events).steps.flatMap((step) => (step.kind === "text" || step.kind === "reasoning" ? [`${step.kind}: ${step.text.trim()}`] : [step.kind]));

test("a note to the user that arrives as a second thinking block shows as text, not as part of the thought", async () => {
  const { query, h, done } = await begin();
  query.send(init(), start("m1"), ...thinking_frames(0, thought), ...thinking_frames(1, note), ...call_frames(2, "tu-1"), delta("tool_use", { output_tokens_details: { thinking_tokens: 426 } }), stop());
  await query.call("read", {}, "tu-1");
  query.send(...text_response("m2", "Done"), result());
  await done;
  assert.deepEqual(said(h), [`reasoning: ${thought.trim()}`, `text: ${note.trim()}`, "tool", "text: Done"]);
  const round = h.api_messages.find((message) => message.role === "assistant" && message.tool_calls?.length);
  assert.equal(round?.role === "assistant" && round.content, note);
  assert.equal(round?.role === "assistant" && round.reasoning, thought);
});

test("a note between two tool calls of one response stays between them", async () => {
  const { query, h, done } = await begin();
  query.send(init(), start("m1"), ...thinking_frames(0, thought), ...call_frames(1, "tu-1"), ...thinking_frames(2, note), ...call_frames(3, "tu-2"), delta("tool_use"), stop());
  await Promise.all([query.call("read", {}, "tu-1"), query.call("read", {}, "tu-2")]);
  query.send(...text_response("m2", "Done"), result());
  await done;
  assert.deepEqual(said(h), [`reasoning: ${thought.trim()}`, "tool", `text: ${note.trim()}`, "tool", "text: Done"]);
});

test("a note that only the snapshot carries shows once as text", async () => {
  const { query, h, done } = await begin();
  query.send(init(), start("m1"), ...thinking_frames(0, thought), thinking_block(1), assistant("m1", [thinking(note)], { uuid: "u-note" }), block_stop(1), ...call_frames(2, "tu-1"), delta("tool_use"), stop());
  await query.call("read", {}, "tu-1");
  query.send(...text_response("m2", "Done"), result());
  await done;
  assert.deepEqual(said(h), [`reasoning: ${thought.trim()}`, `text: ${note.trim()}`, "tool", "text: Done"]);
});

test("an empty note adds no step", async () => {
  const { query, h, done } = await begin();
  query.send(init(), start("m1"), ...thinking_frames(0, thought), ...thinking_frames(1, ""), ...call_frames(2, "tu-1"), delta("tool_use"), stop());
  await query.call("read", {}, "tu-1");
  query.send(...text_response("m2", "Done"), result());
  await done;
  assert.deepEqual(said(h), [`reasoning: ${thought.trim()}`, "tool", "text: Done"]);
});

test("a lone thinking block that cost no thinking tokens turns into text in place", async () => {
  const { query, h, done } = await begin();
  query.send(init(), start("m1"), ...thinking_frames(0, note), ...call_frames(1, "tu-1"), delta("tool_use", { output_tokens_details: { thinking_tokens: 0 } }), stop());
  await query.call("read", {}, "tu-1");
  query.send(...text_response("m2", "Done"), result());
  await done;
  assert.deepEqual(said(h), [`text: ${note.trim()}`, "tool", "text: Done"]);
  const round = h.api_messages.find((message) => message.role === "assistant" && message.tool_calls?.length);
  assert.equal(round?.role === "assistant" && round.content, note);
  assert.equal(round?.role === "assistant" && round.reasoning, undefined);
});

test("a lone thinking block that cost thinking tokens, or has no count, stays a thought", async () => {
  for (const usage of [delta("tool_use", { output_tokens_details: { thinking_tokens: 90 } }), delta("tool_use")]) {
    const { query, h, done } = await begin();
    query.send(init(), start("m1"), ...thinking_frames(0, thought), ...call_frames(1, "tu-1"), usage, stop());
    await query.call("read", {}, "tu-1");
    query.send(...text_response("m2", "Done"), result());
    await done;
    assert.deepEqual(said(h), [`reasoning: ${thought.trim()}`, "tool", "text: Done"]);
  }
});
