import type { AgentRunSummary, AgentSummary } from "../../../shared/ipc/work.ts";
import type { ToolView } from "../../../shared/tool-view.ts";
import { current_run, type AgentRecord } from "../../agents/records.ts";
import { label_of } from "../../agents/roster.ts";
import type { RunContext } from "../../agents/runner.ts";
import { find_agent, get_agent } from "../../agents/store.ts";
import { can_see, lead_of } from "../../agents/team.ts";
import { require_string } from "../browser/common.ts";
import { ToolArgumentError, type ToolContext } from "../types.ts";

export const agent_id_property = { type: "string", description: "Agent id from deploy_agent, deploy_agents or list_agents, its short form Name#xxxxxxxx or xxxxxxxx, or a unique leading part of the id." };

export const agent_view = (agent: Pick<AgentSummary, "agent_id" | "name">, run: AgentRunSummary): ToolView => ({
  kind: "agent",
  agent_id: agent.agent_id,
  run_id: run.run_id,
  name: agent.name,
  status: run.status,
  report: run.report,
});

export const read_agent_id = (raw: Record<string, unknown>): string => require_string(raw, "agent_id").trim();

export const read_text = (raw: Record<string, unknown>, key: string, max?: number): string => {
  const text = require_string(raw, key).trim();
  if (!text) {
    throw new ToolArgumentError(`${key} must not be blank`);
  }
  if (max !== undefined && text.length > max) {
    throw new ToolArgumentError(`${key} is longer than ${max} characters`);
  }
  return text;
};

export const resolve_agent = (ctx: ToolContext, id: string): AgentRecord => {
  const found = find_agent(id, ctx.chat_id);
  if (!found.agent) {
    throw new Error(found.error);
  }
  return found.agent;
};

export const caller_agent = (ctx: ToolContext): AgentRecord | null => (ctx.review.actor.kind === "agent" ? get_agent(ctx.review.actor.id) : null);

export const readable_agent = (ctx: ToolContext, id: string): AgentRecord => {
  const target = resolve_agent(ctx, id);
  if (!can_see(caller_agent(ctx), target)) {
    throw new Error(`Agent ${label_of(target)} is not in your team or at your level, so you cannot read it. list_agents shows the agents you can read.`);
  }
  return target;
};

const through_lead = {
  message_agent: (lead: AgentRecord) => `Send the instruction to the lead with message_agent and agent_id ${lead.agent_id}; it instructs its members.`,
  continue_agent: (lead: AgentRecord) => `Continue the lead with continue_agent and agent_id ${lead.agent_id}; it continues its members.`,
};

export const owned_agent = (ctx: ToolContext, id: string, tool: "continue_agent" | "cancel_agent" | "message_agent"): AgentRecord => {
  const target = resolve_agent(ctx, id);
  const caller = caller_agent(ctx);
  const lead = lead_of(target);
  if (!caller) {
    if (lead && tool !== "cancel_agent") {
      throw new Error(`${label_of(target)} is a member of the team of ${label_of(lead)}. ${through_lead[tool](lead)}`);
    }
    return target;
  }
  if (lead?.agent_id !== caller.agent_id) {
    throw new Error(`${label_of(target)} is not a member of your team. ${tool} only acts on the members you deployed; list_agents shows them.`);
  }
  return target;
};

const parent_call_id = (ctx: ToolContext): string => {
  const caller = caller_agent(ctx);
  if (!caller) {
    return ctx.call_id;
  }
  return current_run(caller)?.parent_call_id ?? "";
};

export const run_context = (ctx: ToolContext, prompt: string): RunContext => ({
  chat_id: ctx.chat_id,
  parent_message_id: ctx.turn_id,
  parent_call_id: parent_call_id(ctx),
  project_root: ctx.project_root,
  user_request: ctx.user_request,
  mode: ctx.mode,
  settings: ctx.settings,
  prompt,
});
