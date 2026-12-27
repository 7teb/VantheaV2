import assert from "node:assert/strict";
import { test } from "node:test";
import type { HumanDecision } from "../shared/approval.ts";
import type { ReviewActor, ReviewRecord } from "../shared/review.ts";
import { decision_feed } from "../electron/permissions/review-lines.ts";
import { review_statuses } from "../electron/permissions/review-prompt.ts";

const main: ReviewActor = { id: "main", name: "main", kind: "main" };

const record: ReviewRecord = {
  id: "rev-1",
  at: 1,
  actor: main,
  tool: "run_command",
  subject: "git push",
  cwd: ".",
  verdict: "review",
  source: "model",
  reason: "Pushes to the remote.",
  rule_source: "none",
  rule: "",
  last_human_id: null,
};

const answer = (expired: boolean): HumanDecision => ({
  id: `dec-${expired}`,
  at: 2,
  actor: "main",
  tool: "run_command",
  subject: "git push",
  cwd: ".",
  approved: false,
  grant: "once",
  feedback: "",
  reason: record.reason,
  review_id: record.id,
  ...(expired ? { expired: true } : {}),
});

const status_of = (decision: HumanDecision, records: ReviewRecord[]) => decision_feed({ records, decisions: [decision], steps: [] }, main, null, (key) => `d_${key}`)[0]?.status;

test("a card skipped without an answer reaches the review as not answered, not as a user denial", () => {
  assert.equal(status_of(answer(true), [record]), review_statuses.unanswered);
  assert.equal(status_of(answer(true), []), review_statuses.unanswered);
  assert.equal(status_of(answer(false), [record]), review_statuses.user_denied);
});

test("an unanswered line uses the human marker at expiry or falls back to the original review", () => {
  const records = [{ ...record, last_human_id: "request" }];
  const spoken = (decision: HumanDecision, mark: string) =>
    decision_feed({ records, decisions: [decision], steps: [] }, main, mark, (key) => key)[0]?.fields.human_spoke_since;
  assert.equal(spoken(answer(true), "request"), false);
  assert.equal(spoken({ ...answer(true), last_human_id: "steer" }, "steer"), false);
  assert.equal(spoken({ ...answer(true), last_human_id: "steer" }, "later"), true);
});

test("older histories can refer to an expired card as the last answer", () => {
  const first = { ...answer(true), id: "first", last_human_id: "request" };
  const second = { ...answer(true), id: "second", review_id: "rev-2", at: 4, last_human_id: first.id };
  const records = [
    { ...record, last_human_id: "request" },
    { ...record, id: "rev-2", at: 3, last_human_id: first.id },
    { ...record, id: "rev-3", at: 5, last_human_id: second.id },
  ];
  const lines = decision_feed({ records, decisions: [first, second], steps: [] }, main, "request", (key) => key);
  assert.deepEqual(lines.map((line) => line.fields.human_spoke_since), [false, false, false]);
});
