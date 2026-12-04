import type { AgentSummary } from "../../shared/ipc/work.ts";
import type { RunRef } from "./agents-reduce.ts";
import { agents_store, cancel_agent, close_agent_run, open_agent_run } from "./agents.ts";
import type { ActionResult } from "./chat-actions.ts";
import { create_store } from "./create-store.ts";
import { on_active_chat, toggle_dock, ui_store } from "./ui.ts";

type OpenTeam = { chat_id: string; lead_id: string | null } | null;

export const team_store = create_store<OpenTeam>(null);

export const open_team = (lead_id: string | null) => {
  const ui = ui_store.get();
  if (ui.active_chat_id === null) {
    return;
  }
  close_agent_run();
  team_store.set({ chat_id: ui.active_chat_id, lead_id });
  if (ui.dock.kind !== "background") {
    toggle_dock("background");
  }
};

export const close_team = () => team_store.set(null);

export const init_agent_team = (): (() => void) =>
  on_active_chat((chat_id) => {
    const team = team_store.get();
    if (team !== null && team.chat_id !== chat_id) {
      close_team();
    }
  });

export const stop_team = async (lead: AgentSummary | null, members: AgentSummary[]): Promise<ActionResult> => {
  const targets = lead ? [lead] : members.filter((member) => member.runs.some((run) => run.status === "running"));
  const results = await Promise.all(targets.map((agent) => cancel_agent(agent.agent_id)));
  return results.find((result) => !result.ok) ?? { ok: true };
};

const team_lead_id = (agents: AgentSummary[], agent_id: string): string | null => {
  const agent = agents.find((entry) => entry.agent_id === agent_id);
  if (!agent) {
    return null;
  }
  if (agent.profile === "lead") {
    return agent.agent_id;
  }
  const lead = agents.find((entry) => entry.agent_id === agent.lead_id && entry.profile === "lead");
  return lead?.agent_id ?? null;
};

export const open_agent_transcript = (ref: RunRef) => {
  const chat_id = ui_store.get().active_chat_id;
  if (chat_id === null) {
    return;
  }
  const lead_id = team_lead_id(agents_store.get().agents, ref.agent_id);
  team_store.set(lead_id === null ? null : { chat_id, lead_id });
  open_agent_run(ref);
};

export const open_agent = (ref: RunRef, lead_hint = false) => {
  const agent = agents_store.get().agents.find((entry) => entry.agent_id === ref.agent_id);
  if (agent ? agent.profile === "lead" : lead_hint) {
    open_team(ref.agent_id);
    return;
  }
  open_agent_transcript(ref);
};
