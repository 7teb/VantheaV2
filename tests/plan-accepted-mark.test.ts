import assert from "node:assert/strict";
import { test } from "node:test";
import type { Message } from "../shared/chat.ts";
import { plan_state } from "../src/features/chat/assistant-blocks.ts";

const planned = { id: "a1", role: "assistant", steps: ["c0_0", "c1_0"].map((call_id) => ({ kind: "tool", call_id, view: { kind: "plan", text: call_id } })) } as unknown as Message;

const accept = (plan_call_id?: string) => ({ id: "u2", role: "user", text: "", attachments: [], origin: "plan_accept", created_at: "", ...(plan_call_id ? { plan_call_id } : {}) }) as Message;

test("the accepted plan of a message with two plans is known by its call, older chats mark the message", () => {
  assert.deepEqual([...plan_state([planned]).accepted], []);
  assert.deepEqual([...plan_state([planned, accept("c0_0")]).accepted], [["a1", "c0_0"]]);
  assert.deepEqual([...plan_state([planned, accept()]).accepted], [["a1", null]]);
});
