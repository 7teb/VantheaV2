import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { live_run } from "../electron/agents/live.ts";
import { take_agent_notes } from "../electron/agents/reports.ts";
import { cancel_agent, deploy_agent, type StartedRun } from "../electron/agents/runner.ts";
import { get_agent } from "../electron/agents/store.ts";
import { message_lead_tool } from "../electron/tools/agents/message-lead.ts";
import { message_main_agent_tool } from "../electron/tools/agents/message-main.ts";
import { register_active, unregister_active } from "../electron/turn/active.ts";
import { block_until_abort, completed, events, model, request, scripts, stop_runner, tools, wait_for } from "./agents-runner-harness.ts";
import { deploy_lead, deploy_member, rounds_of, start_team_runner, status_of, texts } from "./agent-teams-kit.ts";
import { calls, deferred, parked, reported, stepper, type Step } from "./peer-flow-kit.ts";

const finding = "CAUSE is in src/matrix.ts line 40";

const exploded: Step = async () => {
  throw new Error("provider exploded");
};

const finished: Step = async () => completed({ content: "member report" });

const sent = (started: StartedRun) => wait_for(() => events.some((event) => event.run_id === started.run.run_id && event.type === "tool_end" && event.status === "done"));

before(async () => {
  await start_team_runner();
  tools.push(message_lead_tool, message_main_agent_tool);
});

after(stop_runner);

const lead_messages = async (name: string, last: Step, end: (member: StartedRun) => void) => {
  const gate = deferred();
  const lead_prompt = `${name} lead`;
  scripts.set(lead_prompt, stepper([async () => {
    await gate.promise;
    return completed({ content: "Waiting for the member." });
  }, async () => completed({ content: "team report" })]));
  scripts.set(`${name} member`, stepper([async () => calls(["message_lead", { text: finding }]), last]));
  const lead = deploy_lead(`early-${name}`, lead_prompt);
  await parked(lead);
  const member = deploy_member(lead, `${name} member`);
  await sent(member);
  end(member);
  await wait_for(() => status_of(member) !== "running");
  gate.resolve();
  await reported(lead.run.run_id);
  return texts(rounds_of(lead_prompt).at(-1)?.messages ?? []);
};

const main_notes = async (name: string, last: Step) => {
  const chat_id = `early-${name}`;
  register_active(chat_id, `turn-${chat_id}`, () => undefined, model, "");
  try {
    scripts.set(`${name} agent`, stepper([async () => calls(["message_main_agent", { text: finding }]), last]));
    const started = deploy_agent(request(`${name} agent`, { chat_id }));
    await wait_for(() => live_run(started.run.run_id) === null);
    return take_agent_notes(chat_id);
  } finally {
    unregister_active(chat_id, `turn-${chat_id}`);
  }
};

const count = (entries: string[], needle: string) => entries.filter((text) => text.includes(needle)).length;

test("a lead reads what a member had sent it, once, when the member is stopped before the lead's next round", async () => {
  const seen = await lead_messages("stopped", block_until_abort, (member) => {
    const agent = get_agent(member.agent.agent_id);
    assert.ok(agent && cancel_agent(agent));
  });
  assert.equal(count(seen, finding), 1);
  assert.equal(count(seen, "finished with status cancelled"), 1);
  assert.ok(seen.findIndex((text) => text.includes(finding)) < seen.findIndex((text) => text.includes("finished with status cancelled")));
});

test("a lead reads what a member had sent it, once, when the member's run fails", async () => {
  const seen = await lead_messages("failed", exploded, () => undefined);
  assert.equal(count(seen, finding), 1);
  assert.equal(count(seen, "finished with status failed"), 1);
});

test("the main agent reads what a sub-agent had sent it, once, when the sub-agent's run fails", async () => {
  const notes = await main_notes("main-failed", exploded);
  assert.equal(notes.length, 2);
  assert.ok(notes[0]?.text.includes(finding));
  assert.match(notes[0]?.content ?? "", /sent you this update while it was working/);
  assert.doesNotMatch(notes[0]?.content ?? "", /is still running|when it finishes/);
  assert.ok(notes[1]?.text.includes("finished with status failed"));
});

test("the report of a completed run still replaces what the agent had sent before it", async () => {
  const seen = await lead_messages("completed", finished, () => undefined);
  assert.equal(count(seen, finding), 0);
  assert.equal(count(seen, "finished with status completed"), 1);
  const notes = await main_notes("main-completed", finished);
  assert.equal(notes.length, 1);
  assert.ok(notes[0]?.text.includes("finished with status completed"));
});
