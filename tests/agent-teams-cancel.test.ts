import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { has_team_notes, take_team_notes } from "../electron/agents/reports.ts";
import { cancel_agent, continue_agent } from "../electron/agents/runner.ts";
import { chat_agents, get_agent } from "../electron/agents/store.ts";
import { cancel_agent_tool } from "../electron/tools/agents/manage.ts";
import { deploy_member_tool } from "../electron/tools/agents/team-deploy.ts";
import { block_until_abort, completed, reports, scripts, stop_runner, wait_for } from "./agents-runner-harness.ts";
import { agent_context, deploy_lead, deploy_member, has_text, main_context, rounds_of, running, settle_chat, start_team_runner, status_of } from "./agent-teams-kit.ts";
import { deferred, parked, run_context, sleep, stepper } from "./peer-flow-kit.ts";

before(start_team_runner);

after(stop_runner);

scripts.set("tc park", block_until_abort);

scripts.set("tc quick", async () => completed({ content: "quick report" }));

test("cancelling a lead stops its running members, leaves finished ones alone and sends no report anywhere", async () => {
  const chat_id = "tc-lead";
  const lead = deploy_lead(chat_id, "tc park", { name: "Matrix" });
  await parked(lead);
  const finished = deploy_member(lead, "tc quick", { name: "Done" });
  await wait_for(() => status_of(finished) === "completed");
  take_team_notes(lead.agent.agent_id);
  const first = deploy_member(lead, "tc park", { name: "M1" });
  const second = deploy_member(lead, "tc park", { name: "M2" });
  await parked(first, second);
  const result = await cancel_agent_tool.execute(main_context(chat_id), { agent_id: lead.agent.agent_id });
  assert.equal(result.status, "done");
  assert.equal(result.text, `Cancelled lead ${lead.agent.agent_id} ("Matrix") and 2 running member(s) of its team. No report will arrive from these runs.`);
  for (const started of [lead, first, second]) {
    assert.equal(status_of(started), "cancelled", started.agent.name);
  }
  assert.equal(status_of(finished), "completed");
  await settle_chat(chat_id);
  assert.equal(reports.some((report) => report.chat_id === chat_id), false);
  assert.equal(has_team_notes(lead.agent.agent_id), false);
});

test("a lead cancelling one member stops only that member and gets no notice", async () => {
  const chat_id = "tc-member";
  const lead = deploy_lead(chat_id, "tc park");
  await parked(lead);
  const first = deploy_member(lead, "tc park", { name: "M1" });
  const second = deploy_member(lead, "tc park", { name: "M2" });
  await parked(first, second);
  const result = await cancel_agent_tool.execute(agent_context(lead, "lead"), { agent_id: first.agent.agent_id });
  assert.match(result.text, /^Cancelled agent/);
  assert.equal(status_of(first), "cancelled");
  assert.equal(running(lead), true);
  assert.equal(running(second), true);
  await sleep(20);
  assert.equal(has_team_notes(lead.agent.agent_id), false);
  await settle_chat(chat_id);
});

test("a member stopped from outside wakes its waiting lead with a cancelled report notice", async () => {
  const chat_id = "tc-outside";
  const gate = deferred();
  scripts.set("tc waiting lead", stepper([async () => {
    await gate.promise;
    return completed({ content: "Waiting for M1." });
  }, async () => completed({ content: "M1 was stopped, the team is done." })]));
  const lead = deploy_lead(chat_id, "tc waiting lead");
  await parked(lead);
  const member = deploy_member(lead, "tc park", { name: "M1" });
  await parked(member);
  gate.resolve();
  await wait_for(() => rounds_of("tc waiting lead").length === 1);
  await sleep(20);
  assert.equal(running(lead), true);
  const agent = get_agent(member.agent.agent_id);
  assert.ok(agent && cancel_agent(agent));
  await wait_for(() => reports.some((report) => report.run_id === lead.run.run_id));
  const resumed = rounds_of("tc waiting lead")[1]?.messages ?? [];
  assert.ok(has_text(resumed, `(${member.agent.agent_id}) finished with status cancelled`));
  assert.ok(has_text(resumed, "stopped from outside your team, by the user or the main agent; no report was written"));
});

test("cancelling a lead that already failed still stops its running members", async () => {
  const chat_id = "tc-failed";
  const gate = deferred();
  scripts.set("tc failing lead", async () => {
    await gate.promise;
    throw new Error("provider exploded");
  });
  const lead = deploy_lead(chat_id, "tc failing lead");
  await parked(lead);
  const member = deploy_member(lead, "tc park", { name: "M1" });
  await parked(member);
  gate.resolve();
  await wait_for(() => status_of(lead) === "failed");
  assert.equal(running(member), true);
  const agent = get_agent(lead.agent.agent_id);
  assert.ok(agent);
  assert.equal(cancel_agent(agent), true);
  assert.equal(status_of(member), "cancelled");
  await settle_chat(chat_id);
});

test("a member run the lead is still starting when the lead is cancelled does not start", async () => {
  const chat_id = "tc-starting";
  const lead = deploy_lead(chat_id, "tc park", { name: "Matrix" });
  await parked(lead);
  const finished = deploy_member(lead, "tc quick", { name: "Done" });
  await wait_for(() => status_of(finished) === "completed");
  const member = get_agent(finished.agent.agent_id);
  const record = get_agent(lead.agent.agent_id);
  assert.ok(member && record);
  const continuing = continue_agent(member, run_context(chat_id, "tc park"));
  const deploying = deploy_member_tool.execute(agent_context(lead, "lead"), { name: "Late", description: "one cell of the matrix", topic: "matrix", prompt: "tc park", profile: "worker", fork_turns: "none" });
  assert.equal(cancel_agent(record), true);
  await assert.rejects(continuing, /is not running, so it cannot start a run of a team member/);
  const deployed = await deploying;
  assert.equal(deployed.status, "failed");
  assert.match(deployed.text, /is not running, so it cannot start a run of a team member/);
  assert.equal(status_of(finished), "completed");
  assert.equal(chat_agents(chat_id).some((agent) => agent.name === "Late"), false);
  await settle_chat(chat_id);
});
