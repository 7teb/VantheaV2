import assert from "node:assert/strict";
import { test } from "node:test";
import { complete_plan } from "../electron/model/plan/complete.ts";
import { answer_frames, created, event, failed, fake_fetch, fake_source, plan_model, plan_run, text_delta, with_source, type Reply } from "./plan-harness.ts";

const overload = "Our servers are currently overloaded. Please try again later.";

const error_event = (error: Record<string, unknown>) => event({ type: "error", error });

const overloads: [string, string][] = [
  ["an error event with server_is_overloaded", error_event({ type: "service_unavailable_error", code: "server_is_overloaded", message: overload, param: null })],
  ["response.failed with server_is_overloaded", failed("server_is_overloaded", overload)],
  ["response.failed with slow_down", failed("slow_down", "Slow down.")],
  ["an error event that names only the type service_unavailable_error", error_event({ type: "service_unavailable_error", code: null, message: overload, param: null })],
  ["an error event that names only the type server_error", error_event({ type: "server_error", code: null, message: "The server had an error.", param: null })],
  ["a flat error event with server_is_overloaded", event({ type: "error", code: "server_is_overloaded", message: overload, param: null })],
];

const broken = (frame: string): Reply => ({ frames: [{ data: created() }, { data: text_delta("half") }, { data: frame }] });

test("an overload reported inside the running stream is retried like the same answer with status 503", async () => {
  for (const [label, frame] of overloads) {
    const done = await plan_run([broken(frame), { frames: answer_frames("whole") }]);
    assert.equal(done.error, null, label);
    assert.equal(done.result?.content, "whole", label);
    assert.equal(done.sent.length, 2, label);
    assert.deepEqual(done.log.slice(0, 2), ["text:half", "retry:2/9:provider_unavailable"], label);
  }
  const body = JSON.stringify({ error: { type: "service_unavailable_error", code: "server_is_overloaded", message: overload, param: null } });
  const refused = await plan_run([{ status: 503, text: body }, { frames: answer_frames("whole") }]);
  assert.equal(refused.result?.content, "whole");
  assert.deepEqual(refused.log.slice(0, 1), ["retry:2/9:provider_unavailable"]);
});

test("an overload that stays ends as provider_unavailable after the retries", async () => {
  const done = await plan_run([broken(overloads[0][1])], { transport: { max_attempts: 3 } });
  assert.equal(done.sent.length, 3);
  assert.equal(done.error?.kind, "provider_unavailable");
  assert.match(done.error?.message ?? "", /server_is_overloaded.*gave up after 3 attempts/);
});

test("side calls on the plan retry an overload inside the stream too", async () => {
  const fake = fake_fetch([broken(overloads[0][1]), { frames: answer_frames("a title") }]);
  const { source } = fake_source();
  const done = await with_source(source, () => complete_plan({ model_id: plan_model.id, messages: [{ role: "user", content: "name it" }], max_tokens: 50 }, undefined, fake.transport));
  assert.equal(done.text, "a title");
  assert.equal(fake.sent.length, 2);
});

test("a wrong request reported inside the stream still fails at once", async () => {
  const wrong: [string, string][] = [
    [error_event({ type: "invalid_request_error", code: "invalid_prompt", message: "Invalid prompt.", param: null }), "bad_request"],
    [error_event({ type: "invalid_request_error", code: null, message: "Unsupported parameter: x", param: "x" }), "bad_request"],
    [event({ type: "error", code: null, message: "Unsupported parameter: x", param: "x" }), "bad_request"],
    [failed("invalid_prompt", "Invalid prompt."), "bad_request"],
    [error_event({ type: "invalid_request_error", code: null, message: "", param: null }), "unexplained"],
    [error_event({ type: "server_error", code: "context_length_exceeded", message: "too long", param: null }), "context_limit"],
    [failed("cyber_policy", "Refused."), "policy"],
  ];
  for (const [frame, kind] of wrong) {
    const done = await plan_run([broken(frame), { frames: answer_frames("whole") }]);
    assert.equal(done.error?.kind, kind, frame);
    assert.equal(done.sent.length, 1, frame);
  }
});
