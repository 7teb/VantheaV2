import assert from "node:assert/strict";
import { test } from "node:test";
import { set_key_source } from "../electron/model/key.ts";
import { stream_round } from "../electron/model/stream.ts";
import { run_turn_loop } from "../electron/turn/loop.ts";
import { body_of, chunk, run, sse } from "./model-stream-harness.ts";
import { harness, make_tool, tool_call } from "./turn-loop-harness.ts";

set_key_source(() => "test");

const failure = { code: 400, message: "Invalid request" };

test("a streamed choice error rejects the round before a buffered tool can execute", async () => {
  const { name, arguments: args, ...rest } = tool_call("probe");
  const frames = [
    { data: chunk({ tool_calls: [{ ...rest, type: "function", function: { name, arguments: args } }] }) },
    { data: sse({ choices: [{ index: 0, delta: {}, error: failure, finish_reason: "error" }] }) },
    { data: "data: [DONE]\n\n" },
  ];
  let requests = 0;
  let calls = 0;
  const probe = make_tool("probe", async () => {
    calls += 1;
    return { status: "done", text: "ok", view: null };
  });
  const rig = harness((request, callbacks, signal) => stream_round(request, callbacks, signal, {
    max_attempts: 1,
    fetch: async () => new Response(body_of(++requests === 1 ? frames : [{ data: chunk({ content: "stop" }, "stop") }])),
  }), [probe]);
  await run_turn_loop(rig.session, rig.messages);
  assert.equal(calls, 0);
  assert.equal(requests, 1);
  const ends = rig.events.filter((event) => event.type === "end");
  assert.equal(ends.length, 1);
  assert.equal(ends[0].status, "failed");
  assert.equal(ends[0].error?.kind, "bad_request");
});

test("an explicit error finish after partial text does not complete the round", async () => {
  const frames = [{ data: chunk({ content: "partial" }) }, { data: chunk({}, "error") }];
  const failed = await run([{ frames }], { transport: { max_attempts: 1 } });
  assert.equal(failed.result, null);
  assert.equal(failed.error?.kind, "stream_interrupted");
});

test("a later stop chunk cannot turn an explicit stream failure back into success", async () => {
  const frames = [{ data: chunk({ content: "partial" }, "error") }, { data: chunk({}, "stop") }];
  const failed = await run([{ frames }], { transport: { max_attempts: 1 } });
  assert.equal(failed.result, null);
  assert.equal(failed.error?.kind, "stream_interrupted");
});

test("an explicit stream error overrides a native refusal with a buffered tool", async () => {
  const frames = [
    { data: chunk({ tool_calls: [{ index: 0, id: "one", type: "function", function: { name: "probe", arguments: "{}" } }] }) },
    { data: sse({ choices: [{ index: 0, delta: {}, native_finish_reason: "refusal", finish_reason: "error" }] }) },
  ];
  const failed = await run([{ frames }], { transport: { max_attempts: 1 } });
  assert.equal(failed.result, null);
  assert.equal(failed.error?.kind, "stream_interrupted");
});

test("a finish event that ends with bare carriage returns at the end of the stream completes the round", async () => {
  const last = chunk({}, "stop").replaceAll("\n", "\r");
  const completed = await run([{ frames: [{ data: chunk({ content: "whole answer" }) }, { data: last }] }], { transport: { max_attempts: 1 } });
  assert.equal(completed.error, null);
  assert.equal(completed.result?.content, "whole answer");
  assert.equal(completed.result?.finish_reason, "stop");
});
