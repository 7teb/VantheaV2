import { agent_label } from "../../shared/peer-notes.ts";
import type { AgentRecord } from "./records.ts";
import type { RosterEntry } from "./roster.ts";

type Member = Pick<AgentRecord, "agent_id" | "lead_id">;

const label = (agent: Pick<AgentRecord, "name" | "agent_id">) => agent_label(agent.name, agent.agent_id);

export const lead_entry = (entries: RosterEntry[], agent: Member): RosterEntry | null => {
  if (!agent.lead_id) {
    return null;
  }
  return entries.find((entry) => entry.agent.agent_id === agent.lead_id && entry.agent.profile === "lead") ?? null;
};

const parent_in = (entries: RosterEntry[], agent: Member): string => lead_entry(entries, agent)?.agent.agent_id ?? "";

const members_of = (entries: RosterEntry[], lead: Member): RosterEntry[] => entries.filter((entry) => lead_entry(entries, entry.agent)?.agent.agent_id === lead.agent_id);

const visible = (entries: RosterEntry[], viewer: Member, target: Member): boolean =>
  target.agent_id === viewer.agent_id ||
  parent_in(entries, target) === parent_in(entries, viewer) ||
  parent_in(entries, target) === viewer.agent_id ||
  parent_in(entries, viewer) === target.agent_id;

const self_of = (entries: RosterEntry[], self_id: string | null): AgentRecord | null => entries.find((entry) => entry.agent.agent_id === self_id)?.agent ?? null;

export const roster_view = (entries: RosterEntry[], self_id: string | null): RosterEntry[] => {
  const self = self_of(entries, self_id);
  return self ? entries.filter((entry) => visible(entries, self, entry.agent)) : entries;
};

export const roster_head = (entries: RosterEntry[], self_id: string | null, time: string): string => {
  if (self_id === null) {
    return `Agents in this chat at ${time}. You are the main agent; these are your sub-agents.`;
  }
  const self = self_of(entries, self_id);
  if (!self) {
    return `Agents in this chat at ${time}. The main agent leads the work; reach it with message_main_agent.`;
  }
  const lead = lead_entry(entries, self);
  if (lead) {
    return `Your team at ${time}. ${label(lead.agent)} leads it; reach your lead with message_lead. The other lines are the members of your team.`;
  }
  if (self.profile === "lead") {
    return `Agents around you at ${time}. You lead a team: the lines marked "your team" are your members. The other lines are agents at your level, which you reach with message_peer. The main agent leads the work; reach it with message_main_agent.`;
  }
  return `Agents in this chat at ${time}. The main agent leads the work; reach it with message_main_agent.`;
};

const team_part = (entries: RosterEntry[], entry: RosterEntry): string => {
  const members = members_of(entries, entry.agent);
  return `team of ${members.length}, ${members.filter((member) => member.running).length} running`;
};

export const line_mark = (entries: RosterEntry[], self_id: string | null, entry: RosterEntry): { label: string; part: string } => {
  const own = label(entry.agent);
  const lead = lead_entry(entries, entry.agent);
  if (self_id === null) {
    if (lead) {
      return { label: own, part: `team of ${label(lead.agent)}` };
    }
    return { label: own, part: entry.agent.profile === "lead" ? team_part(entries, entry) : "" };
  }
  if (lead?.agent.agent_id === self_id) {
    return { label: `${own} (your team)`, part: "" };
  }
  const self = self_of(entries, self_id);
  if (self && lead_entry(entries, self)?.agent.agent_id === entry.agent.agent_id) {
    return { label: `${own} (your lead)`, part: "" };
  }
  return { label: own, part: "" };
};

export const overlap_route = (entries: RosterEntry[], own: RosterEntry, peer: RosterEntry, relations: string): { tail: string; digest: string | null } => {
  const name = label(peer.agent);
  const own_lead = lead_entry(entries, own.agent);
  const peer_lead = lead_entry(entries, peer.agent);
  if (parent_in(entries, own.agent) === parent_in(entries, peer.agent)) {
    return { tail: `Agree with ${name} on who changes what, with message_peer.`, digest: null };
  }
  if (own_lead?.agent.agent_id === peer.agent.agent_id) {
    return { tail: "Tell your lead with message_lead who should change what.", digest: null };
  }
  if (peer_lead?.agent.agent_id === own.agent.agent_id) {
    return { tail: "Settle it with message_agent.", digest: null };
  }
  const digest = `Overlap between ${label(own.agent)} and ${name}${peer_lead ? ` of the team of ${label(peer_lead.agent)}` : ", which works directly for the main agent"}: ${relations}.`;
  if (!own_lead && peer_lead) {
    const other = label(peer_lead.agent);
    return { tail: `${name} is a member of the team of ${other}. Settle it with ${other} through message_peer.`, digest };
  }
  return { tail: `${name} is not in your team and you cannot message it. Tell your lead with message_lead; the leads settle who changes what.`, digest };
};
