import assert from "node:assert/strict";
import { test } from "node:test";
import type { SteerMessage } from "../shared/chat.ts";
import { set_claude_runtime } from "../electron/claude/runtime.ts";
import { run_claude_turn } from "../electron/turn/claude/drive.ts";
import { claude_harness, ends, fake_runtime, test_hooks, transcript } from "./claude-turn-kit.ts";
import { init, result, text_response } from "./claude-frames.ts";

test("a steer that arrives while the Stop hooks run reaches Claude in another round", { timeout: 10_000 }, async () => {
  const steers: SteerMessage[] = [];
  let stops = 0;
  const fake = fake_runtime();
  set_claude_runtime(fake.runtime);
  const h = claude_harness([], {
    steers: { next: () => steers[0] ?? null, noted: async () => [], take: () => void steers.shift() },
    hooks: test_hooks({
      stop: async () => {
        stops += 1;
        if (stops === 1) {
          steers.push({ id: "steer-1", text: "Also cover tests", at: 5, attachments: [] });
        }
        return { kind: "end" };
      },
    }),
  });
  const done = run_claude_turn(h.session, h.input);
  const query = await fake.opened();
  await query.next_push();
  query.send(init(), ...text_response("m1", "All good"), result());
  const pushed = await query.next_push();
  assert.match(JSON.stringify(pushed.message.content), /Also cover tests/);
  query.send(...text_response("m2", "Covered"), result({ user_message_uuids: [pushed.uuid] }));
  await done;
  assert.equal(stops, 2);
  assert.deepEqual(steers, []);
  assert.equal(ends(h.events).length, 1);
  assert.equal(transcript(h.events).status, "done");
});
