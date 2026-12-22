import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { deploy_agent } from "../electron/agents/runner.ts";
import { max_running_agents } from "../electron/settings/user-config.ts";
import { cancel_agent_tool } from "../electron/tools/agents/manage.ts";
import { continue_agent_tool, deploy_agent_tool } from "../electron/tools/agents/start.ts";
import { deploy_member_tool } from "../electron/tools/agents/team-deploy.ts";
import { register_active, unregister_active } from "../electron/turn/active.ts";
import { block_until_abort, completed, model, request, scripts, stop_runner, tools, wait_for } from "./agents-runner-harness.ts";
import { agent_context, deploy_lead, main_context, settle_chat, start_team_runner, status_of } from "./agent-teams-kit.ts";
import { parked } from "./peer-flow-kit.ts";

before(start_team_runner);

after(stop_runner);

tools.push(deploy_member_tool);

scripts.set("tl park", block_until_abort);

scripts.set("tl quick", async () => completed({ content: "done" }));

const member_args = (index: number) => ({ name: `M${index}`, description: "one cell of the matrix", topic: "matrix", prompt: "tl park", profile: "worker", fork_turns: "none" });

test("members count toward max_running_agents and the full limit stops the lead and the main agent alike", async () => {
  const chat_id = "tl-limit";
  const limit = max_running_agents();
  const finished = deploy_agent(request("tl quick", { chat_id, name: "Earlier" }));
  await wait_for(() => status_of(finished) === "completed");
  const lead = deploy_lead(chat_id, "tl park");
  await parked(lead);
  const as_lead = agent_context(lead, "lead");
  const member_ids: string[] = [];
  for (let index = 1; index < limit; index += 1) {
    const result = await deploy_member_tool.execute(as_lead, member_args(index));
    assert.equal(result.status, "done", result.text);
    member_ids.push(result.view?.kind === "agent" ? result.view.agent_id : "");
  }
  const full = new RegExp(`At most ${limit} agents can run at once in this chat`);
  const from_lead = await deploy_member_tool.execute(as_lead, member_args(limit));
  assert.equal(from_lead.status, "failed");
  assert.match(from_lead.text, full);
  const turn_id = `turn-${chat_id}`;
  register_active(chat_id, turn_id, () => undefined, model, "");
  try {
    const as_main = main_context(chat_id, { turn_id });
    const from_main = await deploy_agent_tool.execute(as_main, { name: "Extra", description: "one more", topic: "other", prompt: "tl park", profile: "worker", fork_turns: "none" });
    assert.equal(from_main.status, "failed");
    assert.match(from_main.text, full);
    const again = await continue_agent_tool.execute(as_main, { agent_id: finished.agent.agent_id, prompt: "tl park" });
    assert.equal(again.status, "failed");
    assert.match(again.text, full);
  } finally {
    unregister_active(chat_id, turn_id);
  }
  const stopped = await cancel_agent_tool.execute(as_lead, { agent_id: member_ids[0] ?? "" });
  assert.equal(stopped.status, "done");
  const freed = await deploy_member_tool.execute(as_lead, member_args(limit));
  assert.equal(freed.status, "done", freed.text);
  await settle_chat(chat_id);
});
