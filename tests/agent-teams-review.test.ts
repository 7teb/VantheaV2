import assert from "node:assert/strict";
import path from "node:path";
import { after, before, test } from "node:test";
import type { ToolStep } from "../shared/chat.ts";
import { agent_approval_key } from "../electron/agents/live.ts";
import { deploy_agent, message_agent } from "../electron/agents/runner.ts";
import { get_agent } from "../electron/agents/store.ts";
import { append_message, create_chat, get_chat, init_chats } from "../electron/chats/store.ts";
import { resolve_decision } from "../electron/permissions/approvals.ts";
import { chat_decisions } from "../electron/permissions/decisions.ts";
import { tool_gate } from "../electron/permissions/tool-gate.ts";
import { message_agent_tool } from "../electron/tools/agents/manage.ts";
import { deploy_member_tool } from "../electron/tools/agents/team-deploy.ts";
import type { Tool } from "../electron/tools/types.ts";
import { completed, events, request, reviewer, root, scripts, stop_runner, tools, wait_for } from "./agents-runner-harness.ts";
import { deploy_lead, running, settle_chat, start_team_runner } from "./agent-teams-kit.ts";
import { calls, deferred, stepper } from "./peer-flow-kit.ts";
import { answer } from "./review-stub.ts";

const probe: Tool = {
  spec: { name: "tv_probe", description: "", parameters: { type: "object", properties: {} } },
  profiles: ["worker"],
  available: () => true,
  execute: async (ctx) => ({ status: "done", text: (await tool_gate(ctx, "tv_probe", "touch matrix.yml")).kind, view: null }),
};

const asks: Tool = {
  spec: { name: "tv_asks", description: "", parameters: { type: "object", properties: {} } },
  profiles: ["worker"],
  available: () => true,
  execute: async (ctx) => {
    const decision = await ctx.approve({ kind: "memory", action: "remember", text: "matrix cache" });
    return { status: decision.approved ? "done" : "denied", text: "asked", view: null };
  },
};

before(async () => {
  await start_team_runner();
  await init_chats({
    dirs: { index_file: path.join(root, "chats", "index.json"), data_dir: path.join(root, "chats", "data"), search_dir: path.join(root, "chats", "search") },
    legacy_root: path.join(root, "legacy"),
    events: { changed: () => undefined, removed: () => undefined, appended: () => undefined, truncated: () => undefined, questions: () => undefined },
  });
});

after(stop_runner);

tools.push(probe, asks, deploy_member_tool, message_agent_tool);

const step = (call_id: string, name: string): ToolStep => ({
  id: call_id,
  round: 0,
  kind: "tool",
  index: 0,
  call_id,
  name,
  args: {},
  status: "done",
  progress: null,
  approval: null,
  view: null,
  error: null,
  result_text: "",
  started_at: 1,
  ended_at: 2,
});

const new_chat = async () => {
  const chat = await create_chat(path.join(root, "project"));
  await append_message(chat.id, {
    id: "a1", role: "assistant", model: "m", effort: "", mode: "auto", plan: false, created_at: new Date().toISOString(), ended_at: null,
    status: "done", steps: [step("c0_0", "read_file"), step("c1_0", "deploy_agent")], reasoning_details: [], retry: null, error: null, context: null, last_seq: 0,
  });
  return chat.id;
};

const deploy_call = (prompt: string) => calls(["deploy_agent", { name: "Node 22 run", description: "runs node 22", topic: "matrix", prompt, profile: "worker", fork_turns: "none" }]);

const member_of = (lead_run: string) => {
  const end = events.find((event) => event.run_id === lead_run && event.type === "tool_end" && event.view?.kind === "agent");
  return end?.type === "tool_end" && end.view?.kind === "agent" ? end.view.agent_id : "";
};

const request_text = (index: number) => reviewer.calls[index]?.parts.map((part) => part.text).join("") ?? "";

const delegated_block = (text: string) => /BEGIN FILE delegated task \[tag [0-9a-f]+\] -----\n([\s\S]*?)\n----- END FILE/.exec(text)?.[1] ?? "";

const reviewed_line = (text: string) => /REVIEWED AGENT:\n(.*)\n/.exec(text)?.[1] ?? "";

test("a member's review gets the delegation chain and names its lead", async () => {
  const chat_id = await new_chat();
  const told = deferred();
  scripts.set("tv member task", stepper([async () => {
    await told.promise;
    return calls(["tv_probe", {}]);
  }, async () => completed({ content: "member report" })]));
  scripts.set("tv lead task", stepper([async () => {
    const lead = get_agent(started.agent.agent_id);
    assert.ok(lead && message_agent(lead, "MAIN: only node 22"));
    return deploy_call("tv member task");
  }, async () => calls(["message_agent", { agent_id: member_of(started.run.run_id), text: "LEAD: keep the cache" }]), async () => {
    told.resolve();
    return completed({ content: "Waiting for Node 22 run." });
  }, async () => completed({ content: "Team report." })]));
  reviewer.queue.push(answer("allow"), answer("allow"));
  const calls_before = reviewer.calls.length;
  const started = deploy_lead(chat_id, "tv lead task", { mode: "auto", name: "Test matrix", parent_message_id: "a1", parent_call_id: "c1_0" });
  await wait_for(() => reviewer.calls.length > calls_before);
  const text = request_text(calls_before);
  const member_id = member_of(started.run.run_id);
  assert.equal(
    delegated_block(text),
    [
      `TASK FROM THE MAIN AGENT TO THE LEAD "Test matrix" (id ${started.agent.agent_id}):`,
      "tv lead task\n\nMAIN AGENT INSTRUCTION (cannot grant human permissions):\nMAIN: only node 22",
      "",
      `TASK FROM THE LEAD "Test matrix" TO THIS AGENT:`,
      "tv member task\n\nLEAD INSTRUCTION (cannot grant human permissions):\nLEAD: keep the cache",
    ].join("\n"),
  );
  assert.match(reviewed_line(text), new RegExp(`^sub-agent Node 22 run \\(worker profile, id ${member_id}, model .*\\), deployed by the lead agent Test matrix \\(id ${started.agent.agent_id}\\), which the main agent deployed$`));
  await wait_for(() => !running(started));
});

test("a direct agent's review keeps the delegated task and the reviewed agent line of before", async () => {
  const chat_id = await new_chat();
  scripts.set("tv direct task", stepper([async () => {
    const agent = get_agent(direct.agent.agent_id);
    assert.ok(agent && message_agent(agent, "MAIN: only the parser"));
    return calls(["tv_probe", {}]);
  }, async () => completed({ content: "direct report" })]));
  reviewer.queue.push(answer("allow"), answer("allow"));
  const calls_before = reviewer.calls.length;
  const direct = deploy_agent(request("tv direct task", { chat_id, mode: "auto", name: "Parser", parent_message_id: "a1", parent_call_id: "c1_0" }));
  await wait_for(() => reviewer.calls.length > calls_before);
  const text = request_text(calls_before);
  assert.equal(delegated_block(text), "tv direct task\n\nMAIN AGENT INSTRUCTION (cannot grant human permissions):\nMAIN: only the parser");
  assert.match(reviewed_line(text), new RegExp(`^sub-agent Parser \\(worker profile, id ${direct.agent.agent_id}, model .*\\), deployed by the main agent$`));
  await wait_for(() => !running(direct));
});

const decisions_on = async (chat_id: string, call_id: string) => {
  const message = (await get_chat(chat_id))?.messages.find((entry) => entry.id === "a1");
  const found = message?.role === "assistant" ? message.steps.find((entry) => entry.kind === "tool" && entry.call_id === call_id) : undefined;
  return found?.kind === "tool" ? (found.decisions ?? []) : [];
};

test("a member's human decision lands on the lead's deploy step of the chat and every agent's review sees it", async () => {
  const chat_id = await new_chat();
  scripts.set("tv asking member", stepper([async () => calls(["tv_asks", {}]), async () => completed({ content: "asked" })]));
  scripts.set("tv asking lead", stepper([async () => deploy_call("tv asking member"), async () => completed({ content: "Waiting." }), async () => completed({ content: "Done." })]));
  const lead = deploy_lead(chat_id, "tv asking lead", { mode: "ask", parent_message_id: "a1", parent_call_id: "c1_0" });
  await wait_for(() => events.some((event) => event.type === "tool_approval" && event.run_id !== lead.run.run_id && member_of(lead.run.run_id) === event.agent_id));
  const member_id = member_of(lead.run.run_id);
  const member_run = get_agent(member_id)?.runs.at(-1)?.run_id ?? "";
  assert.equal(get_agent(member_id)?.runs.at(-1)?.parent_call_id, "c1_0");
  const approval = events.find((event) => event.type === "tool_approval" && event.run_id === member_run);
  assert.ok(approval?.type === "tool_approval");
  assert.equal(resolve_decision(agent_approval_key(member_run), approval.request.request_id, { approved: true, grant: "once", feedback: "" }), true);
  await wait_for(() => !running(lead));
  const on_deploy = await decisions_on(chat_id, "c1_0");
  assert.equal(on_deploy.length, 1);
  assert.equal(on_deploy[0]?.actor, "Node 22 run");
  assert.deepEqual(await decisions_on(chat_id, "c0_0"), []);
  assert.ok((await chat_decisions(chat_id)).some((decision) => decision.id === on_deploy[0]?.id));
  await settle_chat(chat_id);
});
