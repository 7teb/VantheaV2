import assert from "node:assert/strict";
import { test } from "node:test";
import { sent_estimate } from "../electron/context/calibration.ts";
import { note_continuation_text } from "../electron/context/compact-text.ts";
import { removed_output_stub } from "../electron/context/window.ts";
import { ModelError } from "../electron/model/errors.ts";
import type { ApiMessage } from "../electron/model/types.ts";
import { run_compaction_turn } from "../electron/turn/loop.ts";
import { compaction_steps, recording, setup, small } from "./turn-compaction-harness.ts";
import { completed, ends, tool_call, transcript } from "./turn-loop-harness.ts";

const output = (index: number, chars: number): ApiMessage[] => [
  { role: "assistant", content: null, tool_calls: [{ id: `t${index}`, type: "function", function: { name: "read_file", arguments: "{}" } }] },
  { role: "tool", tool_call_id: `t${index}`, content: "x".repeat(chars) },
];

const removed_in = (messages: ApiMessage[] | undefined) => (messages ?? []).filter((message) => message.role === "tool" && message.content === removed_output_stub).length;

for (const scenario of ["refusal", "empty continuation"] as const) {
  test(`compaction leaves the original context intact after ${scenario}`, async () => {
    const { stream, calls } = recording((request) => {
      if (scenario === "refusal") {
        return completed({ content: "I can't help with that.", finish_reason: "content_filter" });
      }
      return request.messages.at(-1)?.content === note_continuation_text ? completed({ content: "  " }) : completed({ content: "Partial note", finish_reason: "length" });
    });
    const { h, saved } = setup(stream, "");
    for (let index = 0; index < 20; index += 1) {
      h.messages.push({ role: "assistant", content: `fact-${index}` });
    }
    const before = structuredClone(h.messages);
    await run_compaction_turn(h.session, h.messages);
    assert.deepEqual(saved, []);
    assert.deepEqual(h.messages, before);
    assert.deepEqual(ends(h.events).map((end) => end.status), ["failed"]);
    assert.equal(compaction_steps(h)[0]?.error?.kind, scenario === "refusal" ? "policy" : "note_cut_off");
    assert.equal(calls.length, scenario === "refusal" ? 1 : 2);
  });
}

for (const content of ["", "Checking"]) {
  test(`a tool call with tools off ${content ? "and text next to it is never saved as the note" : "and no text is asked again"}`, async () => {
    const { stream, calls } = recording((_request, call) =>
      call < 3 ? completed({ content, tool_calls: [tool_call("read_file")], finish_reason: "tool_calls" }) : completed({ content: "TASK: fix the parser" }),
    );
    const { h, saved } = setup(stream, "");
    await run_compaction_turn(h.session, h.messages);
    assert.equal(calls.length, content ? 2 : 3);
    assert.equal(saved.length, content ? 0 : 1);
    assert.doesNotMatch(JSON.stringify(saved), /Checking/);
  });
}

test("a finished note counts whatever other reason the provider names", async () => {
  const { stream } = recording(() => completed({ content: "TASK: fix the parser", finish_reason: "tool_calls" }));
  const { h, saved } = setup(stream, "");
  await run_compaction_turn(h.session, h.messages);
  assert.equal(saved.length, 1);
});

test("a note that is cut off is finished piece by piece and saved whole", async () => {
  const pieces = ["TASK: fix the par", "ser\nSTATE: half", " done\nNEXT: tests"];
  const { calls, stream } = recording((_request, call) => completed({ content: pieces[call - 1], finish_reason: call < 3 ? "length" : "stop" }));
  const { h, saved, sleeps } = setup(stream, "");
  await run_compaction_turn(h.session, h.messages);
  assert.equal(calls.length, 3);
  assert.deepEqual(calls[2]?.messages.slice(-4).map((message) => message.content), [pieces[0], note_continuation_text, pieces[1], note_continuation_text]);
  assert.equal(saved[0]?.note, "TASK: fix the parser\nSTATE: half done\nNEXT: tests");
  assert.deepEqual(sleeps, []);
  assert.equal(compaction_steps(h)[0]?.status, "done");
});

test("a note that is never finished does not replace the context", async () => {
  const { stream } = recording((_request, call) => completed({ content: call === 1 ? "TASK: partial" : "", finish_reason: "length" }));
  const { h, saved } = setup(stream, "");
  const before = structuredClone(h.messages);
  await run_compaction_turn(h.session, h.messages);
  assert.equal(compaction_steps(h)[0]?.status, "failed");
  assert.equal(compaction_steps(h)[0]?.error?.kind, "note_cut_off");
  assert.deepEqual(h.messages, before);
  assert.deepEqual(saved, []);
});

test("a model that keeps sending the same cut off piece is not asked forever", async () => {
  const { calls, stream } = recording(() => completed({ content: "TASK: partial", finish_reason: "length" }));
  const { h, saved, sleeps } = setup(stream, "");
  const before = structuredClone(h.messages);
  await run_compaction_turn(h.session, h.messages);
  assert.equal(calls.length, 2);
  assert.equal(compaction_steps(h)[0]?.error?.kind, "note_cut_off");
  assert.deepEqual(h.messages, before);
  assert.deepEqual(saved, []);
  assert.deepEqual(sleeps, []);
});

test("a request a tenth too long takes a few tries and leaves out little more than it has to", async () => {
  const model = { ...small, context_length: 128_000 };
  const too_long = (messages: ApiMessage[]) => sent_estimate(messages, [], model) * 1.1 > model.context_length;
  const { calls, stream } = recording((request) => {
    if (too_long(request.messages)) {
      throw new ModelError("context_limit", "too long", 400);
    }
    return completed({ content: "TASK: t" });
  });
  const { h } = setup(stream, "");
  h.session.model = model;
  h.messages.push({ role: "user", content: "r".repeat(28_000) });
  for (let index = 0; index < 200; index += 1) {
    h.messages.push(...output(index, 2048));
  }
  h.messages.push(...output(200, 60_000));
  await run_compaction_turn(h.session, h.messages);
  assert.equal(compaction_steps(h)[0]?.status, "done");
  const needed = calls.length > 1 ? removed_in(calls.at(-1)?.messages) : 0;
  assert.ok(calls.length > 2 && calls.length <= 8, `${calls.length} requests`);
  const spare = structuredClone(calls.at(-1)?.messages ?? []);
  const restored = spare.filter((message) => message.role === "tool" && message.content === removed_output_stub).slice(-8);
  restored.forEach((message) => (message.content = "x".repeat(2048)));
  assert.ok(too_long(spare), `${needed} outputs left out, at least 8 of them without need`);
});

test("a request that never fits ends after a few tries, not after one per tool output", async () => {
  const { calls, stream } = recording(() => {
    throw new ModelError("context_limit", "too long", 400);
  });
  const { h, saved, sleeps } = setup(stream, "");
  h.session.model = { ...small, context_length: 128_000 };
  for (let index = 0; index < 200; index += 1) {
    h.messages.push(...output(index, 2048));
  }
  const before = structuredClone(h.messages);
  await run_compaction_turn(h.session, h.messages);
  assert.ok(calls.length <= 14, `${calls.length} requests`);
  assert.equal(removed_in(calls.at(-1)?.messages), 200);
  assert.deepEqual(h.messages, before);
  assert.deepEqual(saved, []);
  assert.deepEqual(sleeps, []);
});

test("every model call of a compaction counts into the usage of the turn", async () => {
  const usage = { prompt_tokens: 100, completion_tokens: 20, reasoning_tokens: 5, cached_tokens: 40, cache_write_tokens: 3 };
  const { stream, calls } = recording((_request, call) =>
    call === 1 ? completed({ tool_calls: [tool_call("read_file")], finish_reason: "tool_calls", usage }) : completed({ content: "TASK: t", usage }),
  );
  const { h } = setup(stream, "");
  await run_compaction_turn(h.session, h.messages);
  assert.equal(calls.length, 2);
  assert.deepEqual(transcript(h.events).usage, { prompt_tokens: 200, completion_tokens: 40, reasoning_tokens: 10, cached_tokens: 80, cache_write_tokens: 6, rounds: 2 });
});
