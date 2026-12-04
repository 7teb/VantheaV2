import assert from "node:assert/strict";
import { test } from "node:test";
import type { Message, UserOrigin } from "../shared/chat.ts";
import { workflow_event_marker } from "../shared/workflow-notes.ts";
import { turns_before_note } from "../src/features/chat/note-rows.ts";
import { chat_rows } from "../src/features/chat/quiet-runs.ts";
import { turn_segments } from "../src/state/turn-groups.ts";

const user = (id: string, origin: UserOrigin, text = ""): Message => ({ id, role: "user", origin, text }) as unknown as Message;

const answer = (id: string): Message => ({ id, role: "assistant", status: "done", steps: [] }) as unknown as Message;

const marked = (messages: Message[], summary_after: string | null = null): string[] => {
  const rows = chat_rows(turn_segments(messages), summary_after);
  return [...turns_before_note(rows, summary_after)].map((segment) => (segment.kind === "turn" ? (segment.messages[0]?.id ?? "") : ""));
};

const workflow_notice = `${workflow_event_marker}\nWorkflow build (run wf_ab12) ended with status completed after 4s.`;

test("a turn is marked when the next row that renders anything is an agent note", () => {
  assert.deepEqual(marked([user("u1", "user"), answer("a1"), user("b1", "background"), user("r1", "agent_report")]), ["a1"]);
  assert.deepEqual(marked([user("u1", "user"), answer("a1"), user("b1", "background"), user("r1", "agent_update")]), ["a1"]);
  assert.deepEqual(marked([user("u1", "user"), answer("a1"), user("b1", "background"), user("w1", "workflow", workflow_notice)]), ["a1"]);
});

test("a turn stays unmarked when a user message, a plain origin note or a compaction line comes first", () => {
  assert.deepEqual(marked([user("u1", "user"), answer("a1"), user("u2", "user"), answer("a2")]), []);
  assert.deepEqual(marked([user("u1", "user"), answer("a1"), user("b1", "background"), user("w1", "workflow", "no notice here")]), []);
  assert.deepEqual(marked([user("u1", "user"), answer("a1"), user("b1", "background"), user("r1", "agent_report")], "b1"), []);
  assert.deepEqual(marked([user("u1", "user"), answer("a1"), user("p1", "plan_accept"), user("r1", "agent_report")]), []);
});
