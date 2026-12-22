import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { send_peer } from "../electron/agents/peers.ts";
import { has_team_notes, take_agent_notes, take_team_notes } from "../electron/agents/reports.ts";
import { continue_agent, deploy_agent } from "../electron/agents/runner.ts";
import { get_agent } from "../electron/agents/store.ts";
import { message_lead_tool } from "../electron/tools/agents/message-lead.ts";
import { message_main_agent_tool } from "../electron/tools/agents/message-main.ts";
import { deploy_member_tool } from "../electron/tools/agents/team-deploy.ts";
import { block_until_abort, completed, events, reports, request, scripts, stop_runner, tools, updates, wait_for } from "./agents-runner-harness.ts";
import { deploy_lead, deploy_member, has_text, rounds_of, running, settle_chat, start_team_runner, status_of } from "./agent-teams-kit.ts";
import { allowed_peer_tool, calls, deferred, parked, peer_request, run_context, sender_of, stepper } from "./peer-flow-kit.ts";

before(start_team_runner);

after(stop_runner);

tools.push(message_main_agent_tool, message_lead_tool, deploy_member_tool, allowed_peer_tool);

scripts.set("tr park", block_until_abort);

const deploy_call = (prompt: string, name = "M1") => calls(["deploy_agent", { name, description: "part of the team task", topic: "matrix", prompt, profile: "worker", fork_turns: "none" }]);

const member_id_of = (lead_run: string) => {
  const end = events.find((event) => event.run_id === lead_run && event.type === "tool_end" && event.view?.kind === "agent");
  return end?.type === "tool_end" && end.view?.kind === "agent" ? end.view.agent_id : "";
};

test("a member's report goes to its lead's next round and never to the main agent", async () => {
  const chat_id = "tr-report";
  const release = deferred();
  scripts.set("tr report member", async () => {
    await release.promise;
    return completed({ content: "M1 found the flaky test in ci.yml" });
  });
  scripts.set("tr report lead", stepper([async () => deploy_call("tr report member"), async () => completed({ content: "Waiting for M1." }), async () => completed({ content: "Team report." })]));
  const lead = deploy_lead(chat_id, "tr report lead");
  await wait_for(() => member_id_of(lead.run.run_id) !== "");
  const member_id = member_id_of(lead.run.run_id);
  release.resolve();
  await wait_for(() => reports.some((report) => report.run_id === lead.run.run_id));
  assert.equal(reports.some((report) => report.agent_id === member_id), false);
  const after_report = rounds_of("tr report lead").at(-1)?.messages ?? [];
  assert.ok(has_text(after_report, `(${member_id}) finished with status completed`));
  assert.ok(has_text(after_report, "Read all of it with get_agent_status and this member's agent_id"));
});

test("message_lead reaches the lead and not the main agent, message_main_agent of a direct agent still does", async () => {
  const chat_id = "tr-update";
  const release = deferred();
  scripts.set("tr update member", stepper([async () => calls(["message_lead", { text: "the cause is in src/matrix.ts" }]), async () => {
    await release.promise;
    return completed({ content: "member report" });
  }]));
  scripts.set("tr update direct", stepper([async () => calls(["message_main_agent", { text: "direct finding" }]), async () => completed({ content: "direct report" })]));
  scripts.set("tr update lead", stepper([async () => deploy_call("tr update member"), async () => completed({ content: "Waiting for M1." }), async () => {
    release.resolve();
    return completed({ content: "Waiting for the report." });
  }, async () => completed({ content: "Team report." })]));
  const lead = deploy_lead(chat_id, "tr update lead");
  const direct = deploy_agent(request("tr update direct", { chat_id, name: "Direct" }));
  await wait_for(() => reports.some((report) => report.run_id === lead.run.run_id) && reports.some((report) => report.run_id === direct.run.run_id));
  assert.equal(updates.some((update) => update.text === "the cause is in src/matrix.ts"), false);
  assert.ok(updates.some((update) => update.text === "direct finding" && update.agent_id === direct.agent.agent_id));
  assert.ok(rounds_of("tr update lead").some((round) => has_text(round.messages, "the cause is in src/matrix.ts")));
});

test("a peer digest between two members goes to their lead, between two leads to the chat", async () => {
  const chat_id = "tr-digest";
  const lead = deploy_lead(chat_id, "tr park", { name: "Alpha" });
  const other = deploy_lead(chat_id, "tr park", { name: "Beta" });
  await parked(lead, other);
  const first = deploy_member(lead, "tr park", { name: "M1" });
  const second = deploy_member(lead, "tr park", { name: "M2" });
  await parked(first, second);
  const sent = await send_peer(sender_of(first), peer_request(second.agent.agent_id, "info", "tokens move to lexer.ts"));
  assert.equal(sent.status, "done");
  const team = take_team_notes(lead.agent.agent_id);
  assert.deepEqual(team.map((note) => (note.kind === "notice" ? note.notice : note.kind)), ["peer_digest"]);
  assert.match(team[0]?.text ?? "", /M1#.* → M2#.*: info, about src\/parser\/tokens\.ts/);
  assert.equal(take_agent_notes(chat_id).some((note) => note.kind === "notice" && note.notice === "peer_digest"), false);
  await send_peer(sender_of(lead), peer_request(other.agent.agent_id, "info", "alpha owns the parser"));
  const chat = take_agent_notes(chat_id);
  assert.ok(chat.some((note) => note.kind === "notice" && note.notice === "peer_digest" && note.text.includes("alpha owns the parser")));
  await settle_chat(chat_id);
});

test("message_lead fails while the lead is not running and delivers nothing", async () => {
  const chat_id = "tr-no-lead";
  const lead_fails = deferred();
  const member_works = deferred();
  scripts.set("tr failing lead", async () => {
    await lead_fails.promise;
    throw new Error("provider exploded");
  });
  scripts.set("tr late member", stepper([async () => {
    await member_works.promise;
    return calls(["message_lead", { text: "late finding" }]);
  }, async () => completed({ content: "late report" })]));
  const lead = deploy_lead(chat_id, "tr failing lead");
  await parked(lead);
  const member = deploy_member(lead, "tr late member");
  await parked(member);
  lead_fails.resolve();
  await wait_for(() => status_of(lead) === "failed");
  member_works.resolve();
  await wait_for(() => !running(member));
  const end = events.find((event) => event.run_id === member.run.run_id && event.type === "tool_end");
  assert.equal(end?.type === "tool_end" ? end.status : "", "failed");
  assert.match(end?.type === "tool_end" ? end.result_text : "", /Your lead is not running/);
  assert.equal(updates.some((update) => update.text === "late finding"), false);
  const kept = take_team_notes(lead.agent.agent_id);
  assert.equal(kept.some((note) => note.text.includes("late finding")), false);
});

test("a member that finishes after its lead failed is kept for the lead's next run and the main agent gets one line", async () => {
  const chat_id = "tr-orphan";
  const release = deferred();
  scripts.set("tr orphan member", async () => {
    await release.promise;
    return completed({ content: "orphan report" });
  });
  scripts.set("tr orphan lead", stepper([async () => deploy_call("tr orphan member"), async () => Promise.reject(new Error("provider exploded")), async () => completed({ content: "Team report after restart." })]));
  const lead = deploy_lead(chat_id, "tr orphan lead");
  await wait_for(() => status_of(lead) === "failed");
  const member_id = member_id_of(lead.run.run_id);
  assert.notEqual(member_id, "");
  release.resolve();
  await wait_for(() => get_agent(member_id)?.runs.at(-1)?.status === "completed");
  await wait_for(() => has_team_notes(lead.agent.agent_id));
  assert.equal(reports.some((report) => report.agent_id === member_id), false);
  const lines = take_agent_notes(chat_id).filter((note) => note.kind === "notice" && note.notice === "peer_digest");
  assert.equal(lines.length, 1);
  assert.match(lines[0]?.text ?? "", new RegExp(`while its lead is not running.*continue_agent with agent_id ${lead.agent.agent_id}`));
  const agent = get_agent(lead.agent.agent_id);
  assert.ok(agent);
  const resumed = await continue_agent(agent, run_context(chat_id, "continue the team"));
  await wait_for(() => reports.some((report) => report.run_id === resumed.run.run_id));
  const first_round = rounds_of("tr orphan lead").at(-1)?.messages ?? [];
  assert.ok(has_text(first_round, `(${member_id}) finished with status completed`));
});
