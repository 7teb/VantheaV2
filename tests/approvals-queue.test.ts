import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import type { ApprovalDecision, PendingApprovalRequest } from "../shared/approval.ts";
import { hold_decision, pending_approvals, resolve_decision, wait_for_decision } from "../electron/permissions/approvals.ts";

const yes: ApprovalDecision = { approved: true, grant: "once", feedback: "" };

const ask = (chat_id: string, name: string, queue: string | undefined, timed = true) => {
  const request: PendingApprovalRequest = { kind: "memory", action: "remember", text: name, request_id: name, ...(timed ? { expires_at: Date.now() + 15_000 } : {}) };
  const updates: (number | undefined)[] = [];
  let decision: ApprovalDecision | null = null;
  void wait_for_decision({ key: `agent:${name}`, chat_id, call_id: "c0_0", request, signal: new AbortController().signal, queue, on_update: (next) => updates.push(next.expires_at) }).then((value) => {
    decision = value;
  });
  return { updates, decided: () => decision };
};

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

const shown = (chat_id: string) => pending_approvals(chat_id).map(({ request }) => [request.request_id, request.expires_at === undefined ? null : request.expires_at - Date.now()]);

beforeEach(() => mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 }));

afterEach(() => mock.timers.reset());

test("a second sub-agent approval keeps its full time until the first one is answered", async () => {
  const first = ask("q1", "a", "q1");
  const second = ask("q1", "b", "q1");
  assert.deepEqual(shown("q1"), [["a", 15_000], ["b", null]]);
  assert.equal(hold_decision("agent:a", "a"), true);
  mock.timers.tick(20_000);
  await flush();
  assert.equal(second.decided(), null);
  resolve_decision("agent:a", "a", yes);
  assert.deepEqual(shown("q1"), [["b", 15_000]]);
  assert.deepEqual(second.updates, [undefined, Date.now() + 15_000]);
  mock.timers.tick(14_999);
  await flush();
  assert.equal(second.decided(), null);
  mock.timers.tick(1);
  await flush();
  assert.equal((second.decided() as ApprovalDecision | null)?.expired, true);
  assert.deepEqual(first.decided(), yes);
});

test("unanswered approvals run out one after the other without anyone looking", async () => {
  const all = ["c", "d", "e"].map((name) => ask("q2", name, "q2"));
  for (const count of [1, 2, 3]) {
    mock.timers.tick(15_000);
    await flush();
    assert.equal(all.filter((entry) => entry.decided()).length, count);
  }
});

test("a card without a time limit holds the ones behind it, and one stopped while waiting never runs out", async () => {
  ask("q3", "f", "q3", false);
  const waiting = ask("q3", "g", "q3");
  assert.equal(hold_decision("agent:g", "g"), true);
  resolve_decision("agent:f", "f", yes);
  mock.timers.tick(60_000);
  await flush();
  assert.equal(waiting.decided(), null);
  resolve_decision("agent:g", "g", yes);
});

test("other chats and requests outside a queue count at once", async () => {
  const entries = [ask("q4", "h", "q4"), ask("q5", "i", "q5"), ask("q4", "j", undefined)];
  mock.timers.tick(15_000);
  await flush();
  assert.equal(entries.every((entry) => entry.decided()), true);
});
