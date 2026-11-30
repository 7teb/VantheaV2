import assert from "node:assert/strict";
import { test } from "node:test";
import type { ApiAssistantMessage, ApiMessage } from "../electron/model/types.ts";
import { run_round } from "../electron/turn/round.ts";
import { completed, harness, make_tool, use_media_root } from "./turn-loop-harness.ts";

use_media_root();

test("reasoning details tied to a provider tool-call id carry the id the app sends for that call", async () => {
  const signature = { type: "reasoning.encrypted", data: "sig", format: "google-gemini-v1", id: "call_386469", index: 0 };
  const other = { type: "reasoning.text", text: "plan", id: "unrelated" };
  const stream = async () =>
    completed({ tool_calls: [{ index: 0, id: "call_386469", name: "noop", arguments: "{}" }], reasoning_details: [signature, other], finish_reason: "tool_calls" });
  const h = harness(stream, [make_tool("noop", async () => ({ status: "done", text: "ok", view: null }))]);
  const messages: ApiMessage[] = [...h.messages, { role: "user", content: "go" }];
  await run_round(h.session, 2, messages, null, 0);
  const assistant = messages.find((message): message is ApiAssistantMessage => message.role === "assistant");
  const sent_id = assistant?.tool_calls?.[0]?.id;
  assert.ok(sent_id && sent_id !== "call_386469");
  assert.deepEqual(assistant?.reasoning_details, [{ ...signature, id: sent_id }, other]);
  const stored = h.events.find((event) => event.type === "reasoning_details");
  assert.deepEqual(stored?.type === "reasoning_details" ? stored.details : null, [{ ...signature, id: sent_id }, other]);
});
