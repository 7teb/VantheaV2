import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { deploy_agent, validate_without_tools } from "../electron/agents/runner.ts";
import { waiting_approvals } from "../electron/agents/live.ts";
import { current_run } from "../electron/agents/records.ts";
import { get_agent } from "../electron/agents/store.ts";
import { cancel_agent_tool, get_agent_status_tool, message_agent_tool } from "../electron/tools/agents/manage.ts";
import { message_lead_tool } from "../electron/tools/agents/message-lead.ts";
import { message_main_agent_tool } from "../electron/tools/agents/message-main.ts";
import { continue_agent_tool } from "../electron/tools/agents/start.ts";
import { deploy_member_tool } from "../electron/tools/agents/team-deploy.ts";
import { ToolArgumentError, type Tool } from "../electron/tools/types.ts";
import { block_until_abort, completed, events, model, request, scripts, settings, stop_runner, tools, wait_for, type Script } from "./agents-runner-harness.ts";
import { agent_context, deploy_lead, deploy_member, effort_model, main_context, rounds_of, running, settle_chat, start_team_runner, status_of } from "./agent-teams-kit.ts";
import { calls, parked, stepper } from "./peer-flow-kit.ts";

before(start_team_runner);

after(stop_runner);

const asks: Tool = {
  spec: { name: "asks_user", description: "", parameters: { type: "object", properties: {} } },
  profiles: ["worker"],
  available: () => true,
  execute: async (ctx) => {
    const decision = await ctx.approve({ kind: "memory", action: "remember", text: "x" });
    return { status: decision.approved ? "done" : "denied", text: "asked", view: null };
  },
};

tools.push(message_main_agent_tool, message_lead_tool, deploy_member_tool, asks);

scripts.set("tt park", block_until_abort);

scripts.set("tt lead park", block_until_abort);

const ask_once: Script = async (messages) => (messages.some((message) => message.role === "tool") ? completed({ content: "asked" }) : calls(["asks_user", {}]));

const member_args = (prompt: string, over: Record<string, unknown> = {}) => ({ name: "Node 22", description: "runs the matrix on node 22", topic: "matrix", prompt, profile: "worker", fork_turns: "none", ...over });

test("a lead can never deploy a lead: not through its tool, not through the runner, not under a worker", async () => {
  const chat_id = "tt-no-lead";
  const lead = deploy_lead(chat_id, "tt park");
  const worker = deploy_agent(request("tt park", { chat_id, name: "Plain" }));
  await parked(lead, worker);
  await assert.rejects(async () => deploy_member_tool.execute(agent_context(lead, "lead"), member_args("tt park", { profile: "lead" })), ToolArgumentError);
  assert.throws(() => deploy_member(lead, "tt park", { profile: "lead" }), /A lead cannot deploy another lead/);
  assert.throws(() => deploy_agent(request("tt park", { chat_id, lead_id: worker.agent.agent_id })), /is not a lead of this chat/);
  await settle_chat(chat_id);
});

test("the lead's deploy_agent links the member, inherits model and effort and keeps the lead's chat anchor", async () => {
  const chat_id = "tt-deploy";
  const lead = deploy_lead(chat_id, "tt park", { model: effort_model, model_id: effort_model.id, effort: "high", parent_message_id: "msg-anchor", parent_call_id: "c4_1" });
  await parked(lead);
  const result = await deploy_member_tool.execute(agent_context(lead, "lead", { turn_id: "msg-anchor", call_id: "c0_0" }), member_args("tt park"));
  assert.equal(result.status, "done", result.text);
  assert.match(result.text, /^Deployed member Node 22#/);
  const member_id = result.view?.kind === "agent" ? result.view.agent_id : "";
  const member = get_agent(member_id);
  assert.equal(member?.lead_id, lead.agent.agent_id);
  assert.equal(member?.model, effort_model.id);
  assert.equal(member?.effort, "high");
  const run = member ? current_run(member) : null;
  assert.equal(run?.parent_message_id, "msg-anchor");
  assert.equal(run?.parent_call_id, "c4_1");
  await settle_chat(chat_id);
});

test("a member is offered message_lead instead of message_main_agent, the others the other way round", async () => {
  const chat_id = "tt-tool-sets";
  scripts.set("tt member asks main", stepper([async () => calls(["message_main_agent", { text: "for the main agent" }]), async () => completed({ content: "member done" })]));
  scripts.set("tt direct", async () => completed({ content: "direct done" }));
  const lead = deploy_lead(chat_id, "tt lead park");
  await parked(lead);
  const member = deploy_member(lead, "tt member asks main");
  const direct = deploy_agent(request("tt direct", { chat_id, name: "Direct" }));
  await wait_for(() => !running(member) && !running(direct));
  const member_tools = rounds_of("tt member asks main")[0]?.tools ?? [];
  assert.ok(member_tools.includes("message_lead"));
  assert.equal(member_tools.includes("message_main_agent"), false);
  for (const prompt of ["tt direct", "tt lead park"]) {
    const offered = rounds_of(prompt)[0]?.tools ?? [];
    assert.ok(offered.includes("message_main_agent"), prompt);
    assert.equal(offered.includes("message_lead"), false, prompt);
  }
  const end = events.find((event) => event.run_id === member.run.run_id && event.type === "tool_end");
  assert.equal(end?.type === "tool_end" ? end.status : "", "failed");
  assert.match(end?.type === "tool_end" ? end.result_text : "", /Unknown tool: message_main_agent/);
  await settle_chat(chat_id);
});

const team_fixture = async (chat_id: string) => {
  const lead_a = deploy_lead(chat_id, "tt park", { name: "Alpha" });
  const lead_b = deploy_lead(chat_id, "tt park", { name: "Beta" });
  await parked(lead_a, lead_b);
  const a1 = deploy_member(lead_a, "tt park", { name: "A1" });
  const a2 = deploy_member(lead_a, "tt park", { name: "A2" });
  const b1 = deploy_member(lead_b, "tt park", { name: "B1" });
  const direct = deploy_agent(request("tt park", { chat_id, name: "Solo" }));
  await parked(a1, a2, b1, direct);
  return { lead_a, lead_b, a1, a2, b1, direct };
};

const text_of = (result: { text: string }) => result.text;

test("a lead acts only on its own members, the main agent instructs members only through their lead", async () => {
  const chat_id = "tt-owned";
  const { lead_a, lead_b, a1, b1, direct } = await team_fixture(chat_id);
  const as_lead = agent_context(lead_a, "lead");
  for (const target of [b1, direct]) {
    for (const [tool, args] of [
      [continue_agent_tool, { agent_id: target.agent.agent_id, prompt: "more" }],
      [cancel_agent_tool, { agent_id: target.agent.agent_id }],
      [message_agent_tool, { agent_id: target.agent.agent_id, text: "narrow it" }],
    ] as const) {
      const result = await tool.execute(as_lead, args);
      assert.equal(result.status, "failed", `${tool.spec.name} ${target.agent.name}`);
      assert.match(text_of(result), /is not a member of your team/);
    }
    assert.equal(running(target), true);
  }
  assert.equal((await message_agent_tool.execute(as_lead, { agent_id: a1.agent.agent_id, text: "narrow it" })).status, "done");
  const as_main = main_context(chat_id);
  const told = await message_agent_tool.execute(as_main, { agent_id: b1.agent.agent_id, text: "narrow it" });
  assert.equal(told.status, "failed");
  assert.match(text_of(told), new RegExp(`member of the team of Beta#.*agent_id ${lead_b.agent.agent_id}`));
  const continued = await continue_agent_tool.execute(as_main, { agent_id: b1.agent.agent_id, prompt: "more" });
  assert.equal(continued.status, "failed");
  assert.match(text_of(continued), new RegExp(`continue_agent and agent_id ${lead_b.agent.agent_id}`));
  assert.equal((await get_agent_status_tool.execute(as_main, { agent_id: b1.agent.agent_id })).status, "done");
  assert.equal((await cancel_agent_tool.execute(as_main, { agent_id: b1.agent.agent_id })).status, "done");
  assert.equal(status_of(b1), "cancelled");
  const cancelled = await cancel_agent_tool.execute(as_lead, { agent_id: a1.agent.agent_id });
  assert.match(text_of(cancelled), /^Cancelled agent/);
  assert.equal(status_of(a1), "cancelled");
  scripts.set("tt again", block_until_abort);
  const again = await continue_agent_tool.execute(as_lead, { agent_id: a1.agent.agent_id, prompt: "tt again" });
  assert.equal(again.status, "done", again.text);
  assert.equal(running(a1), true);
  await settle_chat(chat_id);
});

test("a member reads its team and its lead, not another team", async () => {
  const chat_id = "tt-readable";
  const { lead_a, a1, a2, b1 } = await team_fixture(chat_id);
  const as_member = agent_context(a1, "worker");
  const foreign = await get_agent_status_tool.execute(as_member, { agent_id: b1.agent.agent_id });
  assert.equal(foreign.status, "failed");
  assert.match(text_of(foreign), /is not in your team or at your level/);
  assert.equal((await get_agent_status_tool.execute(as_member, { agent_id: a2.agent.agent_id })).status, "done");
  assert.equal((await get_agent_status_tool.execute(as_member, { agent_id: lead_a.agent.agent_id })).status, "done");
  await settle_chat(chat_id);
});

test("without_tools of a member is checked against the member tool set", () => {
  assert.deepEqual(validate_without_tools("worker", ["message_lead"], settings, model, true), ["message_lead"]);
  assert.throws(() => validate_without_tools("worker", ["message_lead"], settings, model, false), /message_lead is not among them/);
  assert.throws(() => validate_without_tools("worker", ["message_main_agent"], settings, model, true), /message_main_agent is not among them/);
});

test("an approval card of a member carries the name of its lead, a direct agent's carries none", async () => {
  const chat_id = "tt-approvals";
  scripts.set("tt ask", ask_once);
  const lead = deploy_lead(chat_id, "tt park", { name: "Test matrix" });
  await parked(lead);
  const member = deploy_member(lead, "tt ask", { name: "Node 22 run" });
  const direct = deploy_agent(request("tt ask", { chat_id, name: "Solo" }));
  await wait_for(() => waiting_approvals(chat_id).length === 2);
  const by_agent = new Map(waiting_approvals(chat_id).map((entry) => [entry.agent_id, entry]));
  assert.equal(by_agent.get(member.agent.agent_id)?.name, "Node 22 run");
  assert.equal(by_agent.get(member.agent.agent_id)?.lead_name, "Test matrix");
  assert.equal(by_agent.get(direct.agent.agent_id)?.name, "Solo");
  assert.equal("lead_name" in (by_agent.get(direct.agent.agent_id) ?? {}), false);
  await settle_chat(chat_id);
});
