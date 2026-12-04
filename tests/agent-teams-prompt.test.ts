import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { ModelEntry } from "../shared/models.ts";
import { lead_role_section } from "../electron/agents/lead-prompt.ts";
import { agent_role_section } from "../electron/agents/prompt.ts";
import { reminder_interval } from "../electron/agents/session.ts";
import { get_agent } from "../electron/agents/store.ts";
import { deploy_agent } from "../electron/agents/runner.ts";
import { major_effort } from "../electron/model/catalog.ts";
import { compose_sections, render_section, type SectionInput } from "../electron/prompts/sections.ts";
import { message_lead_tool } from "../electron/tools/agents/message-lead.ts";
import { message_main_agent_tool } from "../electron/tools/agents/message-main.ts";
import { deploy_member_tool } from "../electron/tools/agents/team-deploy.ts";
import type { Tool } from "../electron/tools/types.ts";
import { block_until_abort, completed, events, model, request, scripts, stop_runner, tools, wait_for } from "./agents-runner-harness.ts";
import { deploy_lead, deploy_member, rounds_of, running, settle_chat, start_team_runner } from "./agent-teams-kit.ts";
import { calls, deferred, parked } from "./peer-flow-kit.ts";

before(start_team_runner);

after(stop_runner);

const probe: Tool = {
  spec: { name: "tq_probe", description: "", parameters: { type: "object", properties: {} } },
  profiles: ["worker"],
  available: () => true,
  execute: async () => ({ status: "done", text: "probed", view: null }),
};

tools.push(message_main_agent_tool, message_lead_tool, deploy_member_tool, probe);

scripts.set("tq park", block_until_abort);

const section_model: ModelEntry = { ...model, efforts: ["high"], default_effort: "high" };

const base = (over: Partial<SectionInput> = {}): SectionInput => ({
  model: section_model,
  mode: "auto",
  plan: false,
  personality: "pragmatic",
  project_root: "C:/proj",
  scratchpad: null,
  project_docs: [],
  listing: "",
  custom_instructions: "",
  tool_names: new Set(["read_file", "deploy_agent", "message_agent"]),
  user_attachments: false,
  major: false,
  deferred_mcp: [],
  ...over,
});

const titles = (input: SectionInput) => compose_sections(input).map((section) => section.title);

test("a lead gets the team_lead section instead of the main agent's agent sections, and no major mode", async () => {
  assert.ok(titles(base({ lead: true })).includes("team_lead"));
  for (const title of ["sub_agents", "agent_team"]) {
    assert.equal(titles(base({ lead: true })).includes(title), false, title);
  }
  assert.ok(titles(base()).includes("sub_agents") && titles(base()).includes("agent_team"));
  assert.equal(titles(base()).includes("team_lead"), false);
  scripts.set("tq major lead", async () => completed({ content: "done" }));
  const lead = deploy_lead("tq-major", "tq major lead", { effort: major_effort });
  await wait_for(() => !running(lead));
  const system = rounds_of("tq major lead")[0]?.system ?? "";
  assert.ok(system.includes("<team_lead>"));
  assert.equal(system.includes("<major_mode>"), false);
  assert.equal(system.includes("<sub_agents>"), false);
});

test("a member's prompt names its lead and message_lead, a direct agent's prompt stays as before; each names an offered tool", async () => {
  const chat_id = "tq-roles";
  scripts.set("tq member", async () => completed({ content: "member done" }));
  scripts.set("tq direct", async () => completed({ content: "direct done" }));
  const lead = deploy_lead(chat_id, "tq park", { name: "Test matrix" });
  await parked(lead);
  const member = deploy_member(lead, "tq member", { name: "Node 22 run" });
  const direct = deploy_agent(request("tq direct", { chat_id, name: "Solo" }));
  await wait_for(() => !running(member) && !running(direct));
  const member_round = rounds_of("tq member")[0];
  assert.ok(member_round);
  assert.ok(member_round.system.includes(`a member of the team of the lead agent "Test matrix"`));
  assert.ok(member_round.system.includes("message_lead"));
  assert.equal(member_round.system.includes("message_main_agent"), false);
  assert.ok(member_round.tools.includes("message_lead"));
  const direct_round = rounds_of("tq direct")[0];
  const direct_record = get_agent(direct.agent.agent_id);
  assert.ok(direct_round && direct_record);
  assert.ok(direct_round.system.includes(render_section(agent_role_section(direct_record))));
  assert.ok(direct_round.system.includes("message_main_agent"));
  assert.ok(direct_round.tools.includes("message_main_agent"));
  await settle_chat(chat_id);
});

test("a lead's prompt holds the lead role and team_lead, and its tools hold deploy_agent", async () => {
  const chat_id = "tq-lead";
  scripts.set("tq lead role", block_until_abort);
  const lead = deploy_lead(chat_id, "tq lead role", { name: "Docs" });
  await parked(lead);
  const round = rounds_of("tq lead role")[0];
  const record = get_agent(lead.agent.agent_id);
  assert.ok(round && record);
  assert.ok(round.system.includes(render_section(lead_role_section(record))));
  assert.ok(round.system.includes("<team_lead>"));
  assert.ok(round.tools.includes("deploy_agent"));
  await settle_chat(chat_id);
});

const silent_calls = () => calls(...Array.from({ length: reminder_interval }, () => ["tq_probe", {}] as [string, Record<string, unknown>]));

const reminder_of = (prompt: string) =>
  rounds_of(prompt).flatMap((round) => round.messages.flatMap((message) => (typeof message.content === "string" && message.content.includes("tool calls since") ? [message.content] : [])));

test("a member's update reminder names message_lead, and none comes when message_lead was removed", async () => {
  const chat_id = "tq-reminder";
  const busy = (prompt: string) => {
    let round = 0;
    scripts.set(prompt, async () => {
      round += 1;
      return round === 1 ? silent_calls() : completed({ content: "done" });
    });
  };
  busy("tq busy member");
  busy("tq quiet member");
  const lead = deploy_lead(chat_id, "tq park");
  await parked(lead);
  const member = deploy_member(lead, "tq busy member");
  const quiet = deploy_member(lead, "tq quiet member", { without_tools: ["message_lead"] });
  await wait_for(() => !running(member) && !running(quiet));
  const reminders = reminder_of("tq busy member");
  assert.equal(reminders.length, 1);
  assert.ok(reminders[0]?.includes("since your lead last heard from you"));
  assert.ok(reminders[0]?.includes("with message_lead"));
  assert.deepEqual(reminder_of("tq quiet member"), []);
  await settle_chat(chat_id);
});

test("a member whose lead is not running gets no update reminder", async () => {
  const chat_id = "tq-orphan";
  const lead_fails = deferred();
  const member_works = deferred();
  scripts.set("tq failing lead", async () => {
    await lead_fails.promise;
    throw new Error("provider exploded");
  });
  let round = 0;
  scripts.set("tq orphan member", async () => {
    round += 1;
    if (round > 1) {
      return completed({ content: "done" });
    }
    await member_works.promise;
    return silent_calls();
  });
  const lead = deploy_lead(chat_id, "tq failing lead");
  await parked(lead);
  const member = deploy_member(lead, "tq orphan member");
  await parked(member);
  lead_fails.resolve();
  await wait_for(() => !running(lead));
  member_works.resolve();
  await wait_for(() => !running(member));
  assert.equal(round, 2);
  assert.deepEqual(reminder_of("tq orphan member"), []);
  await settle_chat(chat_id);
});

test("a member that calls a tool its lead removed is told that its lead removed it", async () => {
  const chat_id = "tq-removed";
  let round = 0;
  scripts.set("tq removed member", async () => {
    round += 1;
    return round === 1 ? calls(["tq_probe", {}]) : completed({ content: "done" });
  });
  const lead = deploy_lead(chat_id, "tq park");
  await parked(lead);
  const member = deploy_member(lead, "tq removed member", { without_tools: ["tq_probe"] });
  await wait_for(() => !running(member));
  const refused = events.find((event) => event.run_id === member.run.run_id && event.type === "tool_end");
  assert.equal(
    refused?.type === "tool_end" ? refused.result_text : "",
    "tq_probe was removed from your tools by your lead, so the call did not run. Continue without it; if the task cannot be done without it, report that as a blocker.",
  );
  await settle_chat(chat_id);
});
