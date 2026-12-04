import assert from "node:assert/strict";
import { test } from "node:test";
import type { ToolStep } from "../shared/chat.ts";
import type { ToolView } from "../shared/tool-view.ts";
import { has_body, is_agent_message } from "../src/features/tools/tool-body.ts";
import { tool_label, tool_meta } from "../src/features/tools/tool-meta.ts";
import { translate, type Translate } from "../src/i18n/translate.ts";

const t: Translate = (key, vars) => translate("en", key, vars);

const de: Translate = (key, vars) => translate("de", key, vars);

const step = (name: string, status: ToolStep["status"], args: Record<string, unknown>, view: ToolView | null = null): ToolStep => ({
  id: `tool:${name}:${status}`,
  round: 1,
  kind: "tool",
  index: 0,
  call_id: `call-${name}`,
  name,
  args,
  status,
  progress: null,
  approval: null,
  view,
  error: null,
  result_text: "",
  started_at: null,
  ended_at: null,
});

const agent_view = (name: string): ToolView => ({ kind: "agent", agent_id: "agent_1a2b3c4d", run_id: "run_1", name, status: "running", report: "" });

test("a lead deploy row reads differently from a subagent deploy row in both states and both languages, each with the agent name", () => {
  for (const translate_with of [t, de]) {
    for (const status of ["running", "done"] as const) {
      const lead = tool_label(translate_with, step("deploy_agent", status, { name: "Test matrix", profile: "lead" }, status === "done" ? agent_view("Test matrix") : null));
      const worker = tool_label(translate_with, step("deploy_agent", status, { name: "Test matrix", profile: "worker" }, status === "done" ? agent_view("Test matrix") : null));
      assert.notEqual(lead, worker);
      assert.ok(lead.includes("Test matrix"), lead);
      assert.ok(worker.includes("Test matrix"), worker);
    }
  }
  assert.equal(tool_label(t, step("deploy_agent", "done", { name: "Test matrix", profile: "lead" }, agent_view("Test matrix"))), "Deployed lead Test matrix");
  assert.equal(tool_label(t, step("deploy_agent", "done", { name: "Docs", profile: "explore" }, agent_view("Docs"))), "Deployed subagent Docs");
});

test("message_lead renders as an agent message like message_main_agent, not as an unknown tool", () => {
  const lead_message = step("message_lead", "done", { text: "Found the cause in src/parser.ts" }, { kind: "text", text: "Sent to your lead." });
  const main_message = step("message_main_agent", "done", { text: "Found the cause in src/parser.ts" }, { kind: "text", text: "Sent to the main agent." });
  assert.equal(tool_meta(lead_message).icon, tool_meta(main_message).icon);
  assert.equal(tool_meta(lead_message).category, tool_meta(main_message).category);
  assert.equal(tool_meta(lead_message).icon, "agent_message");
  assert.equal(tool_label(t, lead_message), tool_label(t, main_message));
  assert.equal(is_agent_message(lead_message), true);
  assert.equal(has_body(t, lead_message), has_body(t, main_message));
});
