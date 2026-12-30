import assert from "node:assert/strict";
import { test } from "node:test";
import { set_claude_runtime } from "../electron/claude/runtime.ts";
import { run_claude_turn } from "../electron/turn/claude/drive.ts";
import { claude_harness, fake_runtime } from "./claude-turn-kit.ts";
import { assistant, block_stop, delta, init, result, start, stop, system, text_block, text_delta, thinking_block, thinking_delta } from "./claude-frames.ts";

const count = (estimated_tokens: number) => system("thinking_tokens", { estimated_tokens, estimated_tokens_delta: 50 });

test("the thinking estimate of an open round is passed on, one outside a round is not", async (t) => {
  const info = t.mock.method(console, "info", () => {});
  const fake = fake_runtime();
  set_claude_runtime(fake.runtime);
  const h = claude_harness([]);
  const done = run_claude_turn(h.session, h.input);
  const query = await fake.opened();
  await query.next_push();
  query.send(
    init(),
    count(10),
    start("m1"),
    thinking_block(0),
    count(50),
    thinking_delta(0, ""),
    count(200),
    thinking_delta(0, "Compared both plans."),
    block_stop(0),
    text_block(1),
    text_delta(1, "Done."),
    block_stop(1),
    assistant("m1", [{ type: "thinking", thinking: "Compared both plans." }, { type: "text", text: "Done." }]),
    delta("end_turn"),
    stop(),
    count(300),
    result(),
  );
  await done;
  assert.deepEqual(
    h.events.filter((event) => event.type === "thinking_tokens"),
    [
      { type: "thinking_tokens", round: 0, tokens: 50 },
      { type: "thinking_tokens", round: 0, tokens: 200 },
    ],
  );
  assert.equal(info.mock.calls.some((call) => String(call.arguments[0]).includes("thinking_tokens")), false);
});

test("the reasoning part of the output is counted in the usage of a round", async () => {
  const fake = fake_runtime();
  set_claude_runtime(fake.runtime);
  const h = claude_harness([]);
  const done = run_claude_turn(h.session, h.input);
  const query = await fake.opened();
  await query.next_push();
  query.send(
    init(),
    start("m1"),
    text_block(0),
    text_delta(0, "Done."),
    block_stop(0),
    assistant("m1", [{ type: "text", text: "Done." }]),
    delta("end_turn", { output_tokens: 100, output_tokens_details: { thinking_tokens: 75 } }),
    stop(),
    result(),
  );
  await done;
  const usage = h.events.find((event) => event.type === "usage");
  assert.deepEqual([usage?.completion_tokens, usage?.reasoning_tokens], [100, 75]);
});
