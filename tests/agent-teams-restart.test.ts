import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import type { StartedRun } from "../electron/agents/runner.ts";
import { live_runs, read_agent_run } from "../electron/agents/live.ts";
import { drop_agent_notes, has_due_agent_notes, take_agent_notes } from "../electron/agents/reports.ts";
import { cancel_agent, continue_agent, deploy_agent, shutdown_agents_sync } from "../electron/agents/runner.ts";
import { get_agent } from "../electron/agents/store.ts";
import { writes_settled } from "../electron/storage/json-file.ts";
import { continue_agent_tool } from "../electron/tools/agents/start.ts";
import { block_until_abort, reports, request, root, scripts, stop_runner, wait_for } from "./agents-runner-harness.ts";
import { agent_context, deploy_lead, deploy_member, init_team_agents, rounds_of, running, settle_chat, start_team_runner, status_of } from "./agent-teams-kit.ts";
import { label, parked, run_context, sender_of } from "./peer-flow-kit.ts";

before(start_team_runner);

after(stop_runner);

scripts.set("tx park", block_until_abort);

scripts.set("tx continue lead", block_until_abort);

scripts.set("tx continue member", block_until_abort);

const index_file = () => path.join(root, "agents", "index.json");

const restart = async () => {
  shutdown_agents_sync();
  await wait_for(() => live_runs().length === 0);
  await writes_settled(index_file());
  await init_team_agents();
};

const notices = (chat_id: string) => take_agent_notes(chat_id).filter((note) => note.kind === "notice" && note.notice === "agent_report");

const team = async (chat_id: string) => {
  const lead = deploy_lead(chat_id, "tx park", { name: "Matrix" });
  await parked(lead);
  const first = deploy_member(lead, "tx park", { name: "Node22" });
  const second = deploy_member(lead, "tx park", { name: "Node20" });
  await parked(first, second);
  return { lead, first, second };
};

const one_notice = (chat_id: string, lead: StartedRun, members: StartedRun[]) => {
  assert.equal(has_due_agent_notes(chat_id), false);
  const found = notices(chat_id);
  assert.equal(found.length, 1);
  const text = found[0]?.text ?? "";
  assert.match(text, new RegExp(`^Matrix \\(${lead.agent.agent_id}\\) finished with status interrupted`));
  assert.ok(text.includes(`${members.length} of its ${members.length} members were interrupted with it: ${members.map(label).join(", ")}.`));
  assert.ok(text.includes("continue_agent on the lead continues it with its team knowledge"));
};

test("after an app restart a lead and its members are interrupted and the main agent gets one held notice for the team", async () => {
  const chat_id = "tx-close";
  const { lead, first, second } = await team(chat_id);
  const reports_before = reports.length;
  await restart();
  for (const started of [lead, first, second]) {
    assert.equal(status_of(started), "interrupted", started.agent.name);
  }
  assert.equal(reports.length, reports_before);
  one_notice(chat_id, lead, [first, second]);
  assert.deepEqual(notices(chat_id), []);
});

test("the notice of an interrupted lead survives another restart before the main agent takes it, and is gone once taken", async () => {
  const chat_id = "tx-twice";
  const { lead, first, second } = await team(chat_id);
  await restart();
  drop_agent_notes(chat_id);
  await restart();
  one_notice(chat_id, lead, [first, second]);
  await restart();
  assert.deepEqual(notices(chat_id), []);
  await writes_settled(index_file());
  const stored = JSON.parse(await fs.readFile(index_file(), "utf8")) as { agents: Record<string, unknown>[] };
  assert.equal(stored.agents.some((entry) => entry.chat_id === chat_id && "interrupt_notice" in entry), false);
});

test("a crash with a lead and a member still marked running yields the same single notice", async () => {
  const chat_id = "tx-crash";
  await writes_settled(index_file());
  const stored = JSON.parse(await fs.readFile(index_file(), "utf8")) as { version: number; agents: Record<string, unknown>[] };
  const run = (run_id: string) => ({ run_id, prompt: "tx park", status: "running", started_at: "2026-12-03T09:00:00.000Z", ended_at: null, report: "", parent_message_id: "m", parent_call_id: "c1_0" });
  const agent = (agent_id: string, over: Record<string, unknown>) => ({
    agent_id, chat_id, name: agent_id, description: "", topic: "", model: "test/model", effort: "", profile: "worker", without_tools: [], project_root: "", created_at: "2026-12-03T09:00:00.000Z",
    updated_at: "2026-12-03T09:00:00.000Z", runs: [run(`run_${agent_id}`)], scope: [], held: [], ...over,
  });
  const lead = agent("agent_crash_lead", { name: "Matrix", profile: "lead" });
  const member = agent("agent_crash_member", { name: "Node22", lead_id: "agent_crash_lead" });
  await fs.writeFile(index_file(), JSON.stringify({ ...stored, agents: [...stored.agents, lead, member] }));
  await init_team_agents();
  const as_started = (id: string, name: string) => ({ agent: { agent_id: id, name } }) as StartedRun;
  one_notice(chat_id, as_started("agent_crash_lead", "Matrix"), [as_started("agent_crash_member", "Node22")]);
});

test("interrupted direct agents get no notice", async () => {
  const chat_id = "tx-direct";
  const direct = deploy_agent(request("tx park", { chat_id, name: "Solo" }));
  await parked(direct);
  await restart();
  assert.equal(status_of(direct), "interrupted");
  assert.deepEqual(notices(chat_id), []);
});

test("continue_agent on a lead after a restart shows its interrupted team and lets it continue a member", async () => {
  const chat_id = "tx-continue";
  const { lead, first, second } = await team(chat_id);
  await restart();
  notices(chat_id);
  const record = get_agent(lead.agent.agent_id);
  assert.ok(record);
  await continue_agent(record, run_context(chat_id, "tx continue lead"));
  await wait_for(() => rounds_of("tx park").some((round) => round.messages.some((message) => typeof message.content === "string" && message.content.includes("tx continue lead"))));
  const opening = rounds_of("tx park").findLast((round) => round.messages.some((message) => message.content === "tx continue lead"))?.messages ?? [];
  const roster = opening.flatMap((message) => (typeof message.content === "string" && message.content.includes("Agents around you at") ? [message.content] : [])).at(-1) ?? "";
  for (const member of [first, second]) {
    assert.ok(roster.includes(`${label(member)} (your team), topic none, interrupted`), member.agent.name);
  }
  const result = await continue_agent_tool.execute(agent_context(lead, "lead"), { agent_id: first.agent.agent_id, prompt: "tx continue member" });
  assert.equal(result.status, "done", result.text);
  assert.equal(running(first), true);
  await settle_chat(chat_id);
});

test("quitting during cancellation keeps the lead stopped without an interruption notice", async () => {
  const chat_id = "tx-cancel";
  const lead = deploy_lead(chat_id, "tx park");
  await parked(lead);
  const { agent, live } = sender_of(lead);
  assert.equal(cancel_agent(agent), true);
  await restart();
  const restored = get_agent(agent.agent_id);
  const run = restored?.runs.at(-1);
  assert.ok(restored && run);
  assert.equal(run.status, "cancelled");
  assert.equal(notices(chat_id).length, 0);
  assert.equal(live.transcript.status, "stopped");
  assert.equal((await read_agent_run(restored, run)).error, null);
  const stored = JSON.parse(await fs.readFile(index_file(), "utf8")) as { agents: Record<string, unknown>[] };
  assert.equal(stored.agents.find((entry) => entry.agent_id === agent.agent_id)?.interrupt_notice, undefined);
});
