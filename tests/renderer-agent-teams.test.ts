import assert from "node:assert/strict";
import { test } from "node:test";
import type { AgentProfile, AgentRunStatus, AgentRunSummary, AgentSummary } from "../shared/ipc/work.ts";
import type { WorkflowSummary } from "../shared/workflow.ts";
import { crew_order, name_path, team_line } from "../src/features/docks/agents/team-meta.ts";
import { group_tasks, type TaskEntry } from "../src/features/docks/background/task-groups.ts";
import { translate, type Translate } from "../src/i18n/translate.ts";

const t: Translate = (key, vars) => translate("en", key, vars);

const de: Translate = (key, vars) => translate("de", key, vars);

const run = (run_id: string, status: AgentRunStatus, started_at: string): AgentRunSummary => ({
  run_id,
  prompt: `prompt ${run_id}`,
  status,
  started_at,
  ended_at: status === "running" ? null : started_at,
  report: "",
  open_questions: 0,
});

type AgentFields = { profile?: AgentProfile; lead_id?: string; status?: AgentRunStatus; started_at?: string; workflow?: AgentSummary["workflow"] };

const agent = (agent_id: string, fields: AgentFields = {}): AgentSummary => ({
  agent_id,
  chat_id: "c1",
  name: agent_id,
  description: "",
  topic: "",
  model: "model",
  effort: "high",
  profile: fields.profile ?? "worker",
  without_tools: [],
  runs: [run(`run_${agent_id}`, fields.status ?? "completed", fields.started_at ?? "2026-12-03T08:00:00.000Z")],
  ...(fields.lead_id ? { lead_id: fields.lead_id } : {}),
  ...(fields.workflow ? { workflow: fields.workflow } : {}),
});

const lead = (agent_id: string, fields: AgentFields = {}) => agent(agent_id, { ...fields, profile: "lead" });

const teams = (entries: TaskEntry[]) =>
  entries.flatMap((entry) => (entry.kind === "team" ? [{ lead: entry.lead?.agent_id ?? null, members: entry.members.map((member) => member.agent_id) }] : []));

const all_entries = (agents: AgentSummary[], workflows: WorkflowSummary[] = []) => {
  const groups = group_tasks(agents, [], workflows);
  return [...groups.running, ...groups.finished];
};

test("each lead is one team entry with exactly its members, and the main agent's own agents form one entry without a lead", () => {
  const agents = [
    lead("lead_docs", { started_at: "2026-12-03T09:00:00.000Z" }),
    agent("docs_a", { lead_id: "lead_docs" }),
    agent("docs_b", { lead_id: "lead_docs" }),
    lead("lead_tests", { started_at: "2026-12-03T08:30:00.000Z" }),
    agent("tests_a", { lead_id: "lead_tests" }),
    agent("direct_a", { started_at: "2026-12-03T08:10:00.000Z" }),
    agent("direct_b", { profile: "explore", started_at: "2026-12-03T08:20:00.000Z" }),
  ];
  assert.deepEqual(teams(all_entries(agents)), [
    { lead: "lead_docs", members: ["docs_a", "docs_b"] },
    { lead: "lead_tests", members: ["tests_a"] },
    { lead: null, members: ["direct_a", "direct_b"] },
  ]);
});

test("a team entry runs while its lead or any member runs, also when the lead itself failed", () => {
  const running_member = group_tasks([lead("lead_a", { status: "failed" }), agent("member_a", { lead_id: "lead_a", status: "running" })], []);
  assert.deepEqual(teams(running_member.running), [{ lead: "lead_a", members: ["member_a"] }]);
  assert.deepEqual(running_member.finished, []);
  const running_lead = group_tasks([lead("lead_b", { status: "running" }), agent("member_b", { lead_id: "lead_b" })], []);
  assert.deepEqual(teams(running_lead.running), [{ lead: "lead_b", members: ["member_b"] }]);
  const done = group_tasks([lead("lead_c"), agent("member_c", { lead_id: "lead_c", status: "cancelled" })], []);
  assert.deepEqual(done.running, []);
  assert.deepEqual(teams(done.finished), [{ lead: "lead_c", members: ["member_c"] }]);
});

test("a member whose lead is not listed and an agent without a lead link both show in the main agent's entry", () => {
  const agents = [agent("orphan", { lead_id: "agent_gone" }), agent("legacy"), agent("not_a_lead"), agent("pointing_at_worker", { lead_id: "not_a_lead" })];
  assert.deepEqual(teams(all_entries(agents)), [{ lead: null, members: ["orphan", "legacy", "not_a_lead", "pointing_at_worker"] }]);
});

test("agents of a listed workflow are in no team entry", () => {
  const workflow: WorkflowSummary = {
    run_id: "wf_1",
    chat_id: "c1",
    name: "wf_1",
    description: "",
    when_to_use: "",
    status: "running",
    started_at: "2026-12-03T07:00:00.000Z",
    ended_at: null,
    phases: [],
    agents: [],
    logs: [],
    script_path: "",
    resumed_from: null,
    result_preview: "",
    error: "",
    parent_message_id: "m1",
    parent_call_id: "c1",
    counts: { completed: 0, failed: 0, skipped: 0, stopped: 0, cached: 0, running: 0 },
  };
  const agents = [lead("lead_a"), agent("member_a", { lead_id: "lead_a" }), agent("in_wf", { workflow: { run_id: "wf_1", index: 0 } }), agent("direct")];
  assert.deepEqual(teams(all_entries(agents, [workflow])), [
    { lead: "lead_a", members: ["member_a"] },
    { lead: null, members: ["direct"] },
  ]);
});

test("the team line counts agents, running, failed and done and leaves out empty parts; the crew puts running members first; the name path adds the lead", () => {
  const members = [
    agent("m_done"),
    agent("m_run_1", { status: "running" }),
    agent("m_failed", { status: "failed" }),
    agent("m_run_2", { status: "running" }),
    agent("m_run_3", { status: "running" }),
  ];
  assert.equal(team_line(t, members), "5 agents · 3 running · 1 failed · 1 done");
  assert.equal(team_line(de, members), "5 Agents · 3 laufen · 1 fehlgeschlagen · 1 fertig");
  assert.equal(team_line(t, [agent("m_one", { status: "running" })]), "1 agent · 1 running");
  assert.equal(team_line(t, [agent("m_a"), agent("m_b", { status: "interrupted" }), agent("m_c", { status: "failed" })]), "3 agents · 2 failed");
  assert.equal(team_line(t, [agent("m_a"), agent("m_b", { status: "cancelled" })]), "2 agents");
  assert.deepEqual(
    crew_order(members).map((member) => member.agent_id),
    ["m_run_1", "m_run_2", "m_run_3", "m_failed", "m_done"],
  );
  assert.equal(name_path(undefined, "Node 22 run"), "Node 22 run");
  assert.equal(name_path("Test matrix", "Node 22 run"), "Test matrix › Node 22 run");
});
