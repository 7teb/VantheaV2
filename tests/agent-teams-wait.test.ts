import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { after, before, test } from "node:test";
import { report_file } from "../electron/agents/report-file.ts";
import { send_peer } from "../electron/agents/peers.ts";
import { has_team_notes, take_agent_notes, wait_for_input } from "../electron/agents/reports.ts";
import { message_agent } from "../electron/agents/runner.ts";
import { get_agent } from "../electron/agents/store.ts";
import { message_lead_tool } from "../electron/tools/agents/message-lead.ts";
import { message_main_agent_tool } from "../electron/tools/agents/message-main.ts";
import { deploy_member_tool } from "../electron/tools/agents/team-deploy.ts";
import { register_active, unregister_active } from "../electron/turn/active.ts";
import { block_until_abort, completed, model, reports, scripts, stop_runner, tools, wait_for } from "./agents-runner-harness.ts";
import { deploy_lead, deploy_member, has_text, rounds_of, running, settle_chat, start_team_runner, status_of } from "./agent-teams-kit.ts";
import { allowed_peer_tool, calls, deferred, parked, peer_request, sender_of, sleep, stepper } from "./peer-flow-kit.ts";

before(start_team_runner);

after(stop_runner);

tools.push(message_main_agent_tool, message_lead_tool, deploy_member_tool, allowed_peer_tool);

const late_label = "Messages arrived after the report above.";

const gated = (gate: { promise: Promise<void> }, text: string) => async () => {
  await gate.promise;
  return completed({ content: text });
};

const lead_report_of = (run_id: string) => reports.find((report) => report.run_id === run_id);

test("a lead that ends a response while its member runs waits without model calls and finishes after the report", async () => {
  const chat_id = "tw-basic";
  const gate = deferred();
  const release = deferred();
  scripts.set("tw basic member", gated(release, "M1 report: node 22 passes"));
  scripts.set("tw basic lead", stepper([async () => {
    await gate.promise;
    return completed({ content: "Waiting for M1." });
  }, async () => completed({ content: "All of the matrix passes." })]));
  const lead = deploy_lead(chat_id, "tw basic lead");
  await parked(lead);
  const member = deploy_member(lead, "tw basic member", { name: "M1" });
  gate.resolve();
  await wait_for(() => rounds_of("tw basic lead").length === 1 && get_agent(lead.agent.agent_id)?.runs.at(-1)?.status === "running");
  await sleep(40);
  assert.equal(rounds_of("tw basic lead").length, 1);
  assert.equal(status_of(lead), "running");
  release.resolve();
  await wait_for(() => lead_report_of(lead.run.run_id) !== undefined);
  assert.equal(rounds_of("tw basic lead").length, 2);
  assert.ok(has_text(rounds_of("tw basic lead")[1]?.messages ?? [], `(${member.agent.agent_id}) finished with status completed`));
  const mine = reports.filter((report) => report.chat_id === chat_id);
  assert.deepEqual(mine.map((report) => report.agent_id), [lead.agent.agent_id]);
  const saved = await fs.readFile(lead_report_of(lead.run.run_id)?.report_path ?? "", "utf8");
  assert.ok(saved.startsWith("All of the matrix passes."));
  assert.equal(saved.includes("Waiting for M1."), false);
  assert.equal(saved.includes(late_label), false);
  const member_run = get_agent(member.agent.agent_id)?.runs.at(-1);
  const path = report_file(member.agent.agent_id, member_run?.run_id ?? "");
  assert.match(saved, new RegExp(`Team of Lead#[0-9a-f]+: 1 member\\(s\\) \\(1 completed\\)\\.`));
  assert.ok(saved.includes(`- M1#`));
  assert.ok(saved.includes(`(${member.agent.agent_id}), worker, completed after`));
  assert.ok(saved.includes(`Report file: ${path}`));
  assert.equal(await fs.readFile(path, "utf8"), "M1 report: node 22 passes");
});

test("an instruction from the main agent wakes a waiting lead while its member still runs", async () => {
  const chat_id = "tw-instruct";
  const gate = deferred();
  const release = deferred();
  scripts.set("tw instruct member", gated(release, "member report"));
  scripts.set("tw instruct lead", stepper([async () => {
    await gate.promise;
    return completed({ content: "Waiting for M1." });
  }, async () => completed({ content: "Waiting for M1 again." }), async () => completed({ content: "Done." })]));
  const lead = deploy_lead(chat_id, "tw instruct lead");
  await parked(lead);
  const member = deploy_member(lead, "tw instruct member");
  gate.resolve();
  await wait_for(() => rounds_of("tw instruct lead").length === 1);
  await sleep(20);
  const agent = get_agent(lead.agent.agent_id);
  assert.ok(agent && message_agent(agent, "Also run node 20."));
  await wait_for(() => rounds_of("tw instruct lead").length === 2);
  assert.ok(has_text(rounds_of("tw instruct lead")[1]?.messages ?? [], "Also run node 20."));
  assert.equal(running(member), true);
  release.resolve();
  await wait_for(() => lead_report_of(lead.run.run_id) !== undefined);
});

test("a member update wakes the waiting lead, a digest line alone does not", async () => {
  const chat_id = "tw-update";
  const gate = deferred();
  const speak = deferred();
  const release = deferred();
  scripts.set("tw update first", stepper([async () => {
    await speak.promise;
    return calls(["message_lead", { text: "node 22 fails in setup" }]);
  }, gated(release, "first report")]));
  scripts.set("tw update second", gated(release, "second report"));
  scripts.set("tw update lead", stepper([async () => {
    await gate.promise;
    return completed({ content: "Waiting for M1 and M2." });
  }, async () => completed({ content: "Waiting for M1 and M2." }), async () => completed({ content: "Waiting for M2." }), async () => completed({ content: "Waiting." }), async () => completed({ content: "Done." })]));
  const lead = deploy_lead(chat_id, "tw update lead");
  await parked(lead);
  const first = deploy_member(lead, "tw update first", { name: "M1" });
  const second = deploy_member(lead, "tw update second", { name: "M2" });
  await parked(first, second);
  gate.resolve();
  await wait_for(() => rounds_of("tw update lead").length === 1);
  await sleep(20);
  await send_peer(sender_of(first), peer_request(second.agent.agent_id, "info", "I own ci.yml"));
  await sleep(40);
  assert.equal(rounds_of("tw update lead").length, 1);
  speak.resolve();
  await wait_for(() => rounds_of("tw update lead").length === 2);
  assert.ok(has_text(rounds_of("tw update lead")[1]?.messages ?? [], "node 22 fails in setup"));
  release.resolve();
  await wait_for(() => lead_report_of(lead.run.run_id) !== undefined);
});

test("with two members the lead resumes once per report and finishes only after the second", async () => {
  const chat_id = "tw-two";
  const gate = deferred();
  const first_done = deferred();
  const second_done = deferred();
  scripts.set("tw two first", gated(first_done, "first report"));
  scripts.set("tw two second", gated(second_done, "second report"));
  scripts.set("tw two lead", stepper([async () => {
    await gate.promise;
    return completed({ content: "Waiting for both." });
  }, async () => completed({ content: "Waiting for M2." }), async () => completed({ content: "Both done." })]));
  const lead = deploy_lead(chat_id, "tw two lead");
  await parked(lead);
  const first = deploy_member(lead, "tw two first", { name: "M1" });
  deploy_member(lead, "tw two second", { name: "M2" });
  gate.resolve();
  await wait_for(() => rounds_of("tw two lead").length === 1);
  first_done.resolve();
  await wait_for(() => rounds_of("tw two lead").length === 2);
  assert.ok(has_text(rounds_of("tw two lead")[1]?.messages ?? [], `(${first.agent.agent_id}) finished with status completed`));
  await sleep(40);
  assert.equal(status_of(lead), "running");
  assert.equal(rounds_of("tw two lead").length, 2);
  second_done.resolve();
  await wait_for(() => lead_report_of(lead.run.run_id) !== undefined);
  assert.equal(rounds_of("tw two lead").length, 3);
});

test("a lead without running members keeps its report when a late message arrives", async () => {
  const chat_id = "tw-late";
  scripts.set("tw late lead", stepper([async () => {
    const agent = get_agent(lead.agent.agent_id);
    assert.ok(agent && message_agent(agent, "One more thing."));
    return completed({ content: "First answer." });
  }, async () => completed({ content: "Second answer." })]));
  const lead = deploy_lead(chat_id, "tw late lead");
  await wait_for(() => lead_report_of(lead.run.run_id) !== undefined);
  const saved = await fs.readFile(lead_report_of(lead.run.run_id)?.report_path ?? "", "utf8");
  assert.equal(saved, `First answer.\n\n${late_label} The agent's last message after reading them:\n\nSecond answer.`);
});

test("a lead that fails while a member runs lists that member as still running in its report", async () => {
  const chat_id = "tw-failed";
  const gate = deferred();
  scripts.set("tw failed member", block_until_abort);
  scripts.set("tw failed lead", async () => {
    await gate.promise;
    throw new Error("provider exploded");
  });
  const lead = deploy_lead(chat_id, "tw failed lead");
  await parked(lead);
  const member = deploy_member(lead, "tw failed member", { name: "M1" });
  gate.resolve();
  await wait_for(() => lead_report_of(lead.run.run_id) !== undefined);
  assert.equal(status_of(lead), "failed");
  const report = get_agent(lead.agent.agent_id)?.runs.at(-1)?.report ?? "";
  assert.ok(report.includes(`(${member.agent.agent_id}), worker, still running.`));
  assert.ok(report.includes(`continue_agent with agent_id ${lead.agent.agent_id} starts it, and cancel_agent with that id stops them.`));
  await settle_chat(chat_id);
});

test("Major waits for a member after its lead failed and wakes without forwarding the member report", async () => {
  const chat_id = "tw-major";
  const fail = deferred();
  const finish = deferred();
  scripts.set("tw major lead", async () => {
    await fail.promise;
    throw new Error("provider failed");
  });
  scripts.set("tw major member", gated(finish, "member report"));
  const turn = register_active(chat_id, "parent", () => undefined, model, "");
  try {
    const lead = deploy_lead(chat_id, "tw major lead");
    await parked(lead);
    const member = deploy_member(lead, "tw major member");
    const lead_live = sender_of(lead).live;
    const member_live = sender_of(member).live;
    fail.resolve();
    await lead_live.done;
    assert.equal(status_of(lead), "failed");
    assert.equal(status_of(member), "running");
    assert.deepEqual(take_agent_notes(chat_id).map((note) => note.kind === "notice" && note.notice), ["agent_report"]);
    let woke = false;
    const waiting = wait_for_input(chat_id, true, turn.controller.signal).then((input) => {
      woke = true;
      return input;
    });
    await Promise.resolve();
    assert.equal(woke, false);
    finish.resolve();
    await member_live.done;
    assert.equal(await waiting, false);
    assert.equal(has_team_notes(lead.agent.agent_id), true);
    assert.deepEqual(take_agent_notes(chat_id).map((note) => note.kind === "notice" && note.notice), ["peer_digest"]);
  } finally {
    fail.resolve();
    finish.resolve();
    turn.controller.abort();
    unregister_active(chat_id, "parent");
    await settle_chat(chat_id);
  }
});
