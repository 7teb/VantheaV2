import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { max_running_agents } from "../electron/settings/user-config.ts";
import { chat_agents, get_agent } from "../electron/agents/store.ts";
import { deploy_agents_tool, deploy_members_tool } from "../electron/tools/agents/start-group.ts";
import { ToolArgumentError, type ToolContext } from "../electron/tools/types.ts";
import { register_active, unregister_active } from "../electron/turn/active.ts";
import { block_until_abort, model, scripts, stop_runner, wait_for } from "./agents-runner-harness.ts";
import { agent_context, deploy_lead, effort_model, has_text, main_context, seen, settle_chat, start_team_runner } from "./agent-teams-kit.ts";
import { parked } from "./peer-flow-kit.ts";

before(start_team_runner);

after(stop_runner);

const entry = (name: string, over: Record<string, unknown> = {}) => ({ name, description: `builds ${name}`, topic: "kart", prompt: `build ${name}`, profile: "worker", fork_turns: "none", ...over });

const names = ["Track", "Physics", "Tests"];

const prompt_for = (shared: string, all: string[], name: string) => `For all ${all.length} agents started together (${all.join(", ")}):\n\n${shared}\n\nYour own task, ${name}:\n\nbuild ${name}`;

const in_turn = async <T>(chat_id: string, work: (ctx: ToolContext) => Promise<T>): Promise<T> => {
  const turn_id = `turn-${chat_id}`;
  register_active(chat_id, turn_id, () => undefined, model, "");
  try {
    return await work(main_context(chat_id, { turn_id }));
  } finally {
    unregister_active(chat_id, turn_id);
  }
};

test("deploy_agents starts the whole group at once: every agent has the shared part, its own task and the others in its first request", async () => {
  const chat_id = "group-all";
  const prompts = names.map((name) => prompt_for("Track.spawns() returns positions.", names, name));
  prompts.forEach((prompt) => scripts.set(prompt, block_until_abort));
  const result = await in_turn(chat_id, (ctx) => deploy_agents_tool.execute(ctx, { shared: "Track.spawns() returns positions.", agents: names.map((name) => entry(name)) }));
  assert.equal(result.status, "done", result.text);
  assert.match(result.text, /^Deployed 3 agents together/);
  assert.deepEqual(result.view?.kind === "agents" ? result.view.agents.map((agent) => agent.name) : [], names);
  await wait_for(() => prompts.every((prompt) => seen.has(prompt)));
  prompts.forEach((prompt, at) => {
    const first = seen.get(prompt)?.[0];
    assert.ok(first);
    for (const other of names.filter((_, index) => index !== at)) {
      assert.ok(has_text(first.messages.slice(2), `${other}#`) || first.system.includes(`${other}#`), `${names[at]} does not see ${other}`);
    }
  });
  await settle_chat(chat_id);
});

test("without a shared part each agent gets only its own prompt, and one entry can use another model and effort", async () => {
  const chat_id = "group-own";
  for (const name of ["Alone", "Hard"]) scripts.set(`build ${name}`, block_until_abort);
  const result = await in_turn(chat_id, (ctx) => deploy_agents_tool.execute(ctx, { agents: [entry("Alone"), entry("Hard", { model: effort_model.id, effort: "high", profile: "explore" })] }));
  assert.equal(result.status, "done", result.text);
  await wait_for(() => seen.has("build Alone") && seen.has("build Hard"));
  assert.deepEqual(chat_agents(chat_id).map((agent) => [agent.name, agent.model, agent.effort, agent.profile]).sort(), [["Alone", model.id, "", "worker"], ["Hard", effort_model.id, "high", "explore"]]);
  await settle_chat(chat_id);
});

test("one wrong entry starts none of the group and the error names every problem", async () => {
  const chat_id = "group-wrong";
  const result = await in_turn(chat_id, (ctx) => deploy_agents_tool.execute(ctx, { agents: [entry("Good"), entry("Lost", { model: "no/such" }), entry("Forked", { model: effort_model.id, fork_turns: "all" })] }));
  assert.equal(result.status, "failed");
  assert.match(result.text, /No agent was started/);
  assert.match(result.text, /agents\[1\] \(Lost\): Unknown model no\/such/);
  assert.match(result.text, /agents\[2\] \(Forked\): fork_turns all/);
  await assert.rejects(
    in_turn(chat_id, (ctx) => deploy_agents_tool.execute(ctx, { agents: [entry("Good"), entry("NoTask", { prompt: "" }), entry("Odd", { profile: "boss" })] })),
    (error) => error instanceof ToolArgumentError && /\(NoTask\)/.test(error.message) && /\(Odd\): profile must be/.test(error.message),
  );
  await assert.rejects(in_turn(chat_id, (ctx) => deploy_agents_tool.execute(ctx, { agents: [entry("Single")] })), /at least two agents/);
  assert.equal(chat_agents(chat_id).length, 0);
});

test("a group that does not fit under the limit of running agents starts none", async () => {
  const chat_id = "group-limit";
  const count = max_running_agents() + 1;
  const result = await in_turn(chat_id, (ctx) => deploy_agents_tool.execute(ctx, { agents: Array.from({ length: count }, (_, at) => entry(`A${at}`)) }));
  assert.equal(result.status, "failed");
  assert.match(result.text, new RegExp(`these ${count} do not fit and none was started`));
  assert.equal(chat_agents(chat_id).length, 0);
});

test("a lead starts its members as a group, never another lead and never on Fast", async () => {
  const chat_id = "group-lead";
  scripts.set("group lead park", block_until_abort);
  for (const name of ["M1", "M2"]) scripts.set(`build ${name}`, block_until_abort);
  const lead = deploy_lead(chat_id, "group lead park");
  await parked(lead);
  const ctx = agent_context(lead, "lead");
  await assert.rejects(async () => deploy_members_tool.execute(ctx, { agents: [entry("M1"), entry("M2", { profile: "lead" })] }), /\(M2\): profile must be explore or worker/);
  const result = await deploy_members_tool.execute(ctx, { agents: [entry("M1", { fast: true }), entry("M2")] });
  assert.equal(result.status, "done", result.text);
  const ids = result.view?.kind === "agents" ? result.view.agents.map((agent) => agent.agent_id) : [];
  assert.deepEqual(ids.map((id) => [get_agent(id)?.lead_id, get_agent(id)?.fast]), [[lead.agent.agent_id, undefined], [lead.agent.agent_id, undefined]]);
  await settle_chat(chat_id);
});
