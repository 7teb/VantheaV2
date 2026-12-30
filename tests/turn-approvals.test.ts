import assert from "node:assert/strict";
import { test } from "node:test";
import { skips_unanswered, type ApprovalRequest } from "../shared/approval.ts";
import { cancel_chat, hold_decision, resolve_decision, wait_for_decision } from "../electron/permissions/approvals.ts";

const approve = { approved: true, grant: "chat", feedback: "" } as const;

const command: ApprovalRequest = { kind: "command", command: "npm run build", cwd: ".", background: false, review: null, grant_prefix: null };

const reviewer_down: ApprovalRequest = { ...command, review: { id: "r", source: "unavailable", reason: "", rule_source: "none", rule: "", failure: "timeout" } };

const memory: ApprovalRequest = { kind: "memory", action: "remember", text: "x" };

const wait = (key: string, request_id: string, signal: AbortSignal, request: ApprovalRequest = command, chat_id = key) =>
  wait_for_decision({ key, chat_id, call_id: "c0_0", request: { ...request, request_id }, signal });

test("resolve_decision settles a pending wait and only once", async () => {
  const controller = new AbortController();
  const pending = wait("chat-a", "call-1", controller.signal);
  assert.equal(resolve_decision("chat-a", "call-1", { ...approve }), true);
  assert.deepEqual(await pending, { approved: true, grant: "chat", feedback: "" });
  assert.equal(resolve_decision("chat-a", "call-1", { ...approve }), false);
});

test("aborting the signal resolves the wait as denied", async () => {
  const controller = new AbortController();
  const pending = wait("chat-b", "call-2", controller.signal);
  controller.abort();
  const decision = await pending;
  assert.equal(decision.approved, false);
});

test("an already-aborted signal resolves immediately as denied", async () => {
  const controller = new AbortController();
  controller.abort();
  const decision = await wait("chat-c", "call-3", controller.signal);
  assert.equal(decision.approved, false);
});

test("cancel_chat denies every pending wait of that chat", async () => {
  const first = new AbortController();
  const second = new AbortController();
  const one = wait("chat-d", "call-a", first.signal);
  const two = wait("chat-d", "call-b", second.signal);
  cancel_chat("chat-d");
  assert.equal((await one).approved, false);
  assert.equal((await two).approved, false);
  assert.equal(resolve_decision("chat-d", "call-a", { ...approve }), false);
});

test("a reviewed card without an answer is skipped as expired at its deadline", async () => {
  const signal = new AbortController().signal;
  const decision = await wait_for_decision({
    key: "chat-x",
    chat_id: "chat-x",
    call_id: "c0_0",
    request: { ...reviewer_down, request_id: "request-1", expires_at: Date.now() + 20 },
    signal,
  });
  assert.deepEqual(decision, { approved: false, grant: "once", feedback: "", expired: true });
  assert.equal(resolve_decision("chat-x", "request-1", { ...approve }), false);
});

test("holding a card stops its deadline once and keeps it waiting for the human", async () => {
  const signal = new AbortController().signal;
  let holds = 0;
  const pending = wait_for_decision({
    key: "chat-y",
    chat_id: "chat-y",
    call_id: "c0_0",
    request: { ...reviewer_down, request_id: "request-1", expires_at: Date.now() + 30 },
    signal,
    on_update: (held) => {
      assert.equal(held.request_id, "request-1");
      assert.equal(held.expires_at, undefined);
      holds += 1;
    },
  });
  assert.equal(hold_decision("chat-y", "request-1"), true);
  assert.equal(hold_decision("chat-y", "request-1"), true);
  assert.equal(holds, 1);
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(resolve_decision("chat-y", "request-1", { ...approve }), true);
  assert.deepEqual(await pending, { approved: true, grant: "chat", feedback: "" });
  assert.equal(hold_decision("chat-y", "request-1"), false);
});

test("only cards the review raised skip themselves", () => {
  assert.equal(skips_unanswered(reviewer_down), true);
  assert.equal(skips_unanswered(command), false);
  assert.equal(skips_unanswered(memory), false);
  assert.equal(skips_unanswered({ kind: "write", path: "a.ts", created: false, added: 1, removed: 0, diff: [] }), false);
});
