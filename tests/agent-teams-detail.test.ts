import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { report_file } from "../electron/agents/report-file.ts";
import { get_agent } from "../electron/agents/store.ts";
import { get_agent_status_tool } from "../electron/tools/agents/manage.ts";
import { block_until_abort, completed, scripts, stop_runner, wait_for } from "./agents-runner-harness.ts";
import { agent_context, deploy_lead, deploy_member, main_context, running, settle_chat, start_team_runner } from "./agent-teams-kit.ts";
import { parked } from "./peer-flow-kit.ts";

before(start_team_runner);

after(stop_runner);

const long_report = `Findings of the node 22 run. ${"The setup step installs the toolchain and the cache key changes on every run. ".repeat(3000)}END-OF-REPORT`;

test("get_agent_status on a lead lists its team: report paths for the main agent, report pages for the lead", async () => {
  const chat_id = "td-detail";
  scripts.set("td park", block_until_abort);
  scripts.set("td finished", async () => completed({ content: long_report }));
  const lead = deploy_lead(chat_id, "td park", { name: "Matrix" });
  await parked(lead);
  const done = deploy_member(lead, "td finished", { name: "Node22" });
  const busy = deploy_member(lead, "td park", { name: "Node20" });
  await parked(busy);
  await wait_for(() => !running(done));
  const run_id = get_agent(done.agent.agent_id)?.runs.at(-1)?.run_id ?? "";
  const as_main = await get_agent_status_tool.execute(main_context(chat_id), { agent_id: lead.agent.agent_id });
  assert.equal(as_main.status, "done");
  assert.match(as_main.text, /Team \(2\):/);
  assert.ok(as_main.text.includes(`- Node22#${done.agent.agent_id.slice(6, 14)} (${done.agent.agent_id}), worker, completed after`));
  assert.ok(as_main.text.includes(`Report file: ${report_file(done.agent.agent_id, run_id)}`));
  assert.ok(as_main.text.includes(`(${busy.agent.agent_id}), worker, still running.`));
  const as_lead = await get_agent_status_tool.execute(agent_context(lead, "lead"), { agent_id: done.agent.agent_id });
  assert.equal(as_lead.status, "done");
  assert.ok(as_lead.text.includes("Findings of the node 22 run."));
  assert.match(as_lead.text, new RegExp(`Call get_agent_status with agent_id ${done.agent.agent_id} and report_from \\d+ for the rest`));
  assert.equal(as_lead.text.includes("Get-Content"), false);
  assert.equal(as_lead.text.includes("END-OF-REPORT"), false);
  const lead_view = await get_agent_status_tool.execute(agent_context(lead, "lead"), { agent_id: lead.agent.agent_id });
  assert.ok(lead_view.text.includes("Team (2):"));
  assert.equal(lead_view.text.includes("Report file:"), false);
  await settle_chat(chat_id);
});
