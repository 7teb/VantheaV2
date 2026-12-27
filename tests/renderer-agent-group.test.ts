import assert from "node:assert/strict";
import { test } from "node:test";
import type { ToolStep } from "../shared/chat.ts";
import type { ToolView } from "../shared/tool-view.ts";
import { has_body } from "../src/features/tools/tool-body.ts";
import { started_runs, tool_label } from "../src/features/tools/tool-meta.ts";
import { group_phrases } from "../src/features/tools/tool-summary.ts";
import { translate, type Translate } from "../src/i18n/translate.ts";

const t: Translate = (key, vars) => translate("en", key, vars);

const de: Translate = (key, vars) => translate("de", key, vars);

const agents = ["Track", "Physics", "Tests"].map((name, at) => ({ agent_id: `a${at}`, run_id: `r${at}`, name, topic: "kart", lead: false }));

const view: ToolView = { kind: "agents", agents };

const step = (status: ToolStep["status"], args: Record<string, unknown>, shown: ToolView | null): ToolStep => ({
  id: `tool:${status}`, round: 1, kind: "tool", index: 0, call_id: "c1", name: "deploy_agents", args, status, progress: null, approval: null, view: shown, error: null, result_text: "", started_at: null, ended_at: null,
});

test("a group start is one row with the number of agents that opens to the list and knows every run", () => {
  const done = step("done", { agents }, view);
  assert.equal(tool_label(t, done), "Deployed 3 subagents");
  assert.equal(tool_label(de, done), "3 Subagenten gestartet");
  assert.equal(tool_label(t, step("running", { agents }, null)), "Deploying 3 subagents");
  assert.equal(tool_label(t, step("failed", {}, null)), "Deploy subagents");
  assert.equal(has_body(t, done), true);
  assert.deepEqual(started_runs(done).map((run) => run.run_id), ["r0", "r1", "r2"]);
  assert.deepEqual(group_phrases(t, [done]), ["deployed agents"]);
});
