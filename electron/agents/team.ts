import { is_running, type AgentRecord } from "./records.ts";
import { chat_agents, get_agent } from "./store.ts";

type Linked = Pick<AgentRecord, "agent_id" | "chat_id" | "lead_id">;

export const lead_of = (agent: Pick<AgentRecord, "chat_id" | "lead_id">): AgentRecord | null => {
  if (!agent.lead_id) {
    return null;
  }
  const lead = get_agent(agent.lead_id);
  return lead && lead.chat_id === agent.chat_id && lead.profile === "lead" ? lead : null;
};

export const is_member = (agent: Linked): boolean => lead_of(agent) !== null;

export const team_members = (lead: AgentRecord): AgentRecord[] =>
  chat_agents(lead.chat_id)
    .filter((agent) => lead_of(agent)?.agent_id === lead.agent_id)
    .toSorted((a, b) => a.created_at.localeCompare(b.created_at));

export const running_members = (lead: AgentRecord): AgentRecord[] => team_members(lead).filter(is_running);

export const parent_key = (agent: Linked): string => lead_of(agent)?.agent_id ?? agent.chat_id;

export const same_level = (a: Linked, b: Linked): boolean => a.chat_id === b.chat_id && parent_key(a) === parent_key(b);

export const can_see = (viewer: Linked | null, target: Linked): boolean => {
  if (!viewer || viewer.agent_id === target.agent_id || same_level(viewer, target)) {
    return true;
  }
  return lead_of(target)?.agent_id === viewer.agent_id || lead_of(viewer)?.agent_id === target.agent_id;
};

export const running_direct = (chat_id: string): number => chat_agents(chat_id).filter((agent) => is_running(agent) && !is_member(agent)).length;

export const parent_tool = (agent: Pick<AgentRecord, "chat_id" | "lead_id">): "message_lead" | "message_main_agent" => (lead_of(agent) ? "message_lead" : "message_main_agent");

export const parent_phrase = (agent: Pick<AgentRecord, "chat_id" | "lead_id">): "your lead" | "the main agent" => (lead_of(agent) ? "your lead" : "the main agent");
