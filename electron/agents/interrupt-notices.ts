import { current_run, type AgentRecord } from "./records.ts";
import { hold_report } from "./reports.ts";
import { label_of, profile_text } from "./roster.ts";
import { clear_interrupt_notices, interrupt_notices } from "./store.ts";
import { team_members } from "./team.ts";

const interrupt_reason = (lead: AgentRecord, flagged: AgentRecord[]): string => {
  const team = team_members(lead);
  const interrupted = team.filter((member) => flagged.includes(member));
  const labels = interrupted.length ? `: ${interrupted.map(label_of).join(", ")}` : "";
  return `error app_closed: The app was closed while this lead and its team were running. ${interrupted.length} of its ${team.length} members were interrupted with it${labels}. get_agent_status with the lead's agent_id lists the team; continue_agent on the lead continues it with its team knowledge, and it can continue its members.`;
};

export const hold_interrupt_notices = () => {
  const flagged = interrupt_notices();
  const covered = new Set<AgentRecord>();
  for (const lead of flagged) {
    const run = current_run(lead);
    if (lead.profile !== "lead" || !run) {
      continue;
    }
    for (const record of [lead, ...team_members(lead)]) {
      covered.add(record);
    }
    hold_report({
      chat_id: lead.chat_id,
      agent_id: lead.agent_id,
      run_id: run.run_id,
      name: lead.name,
      profile: profile_text(lead),
      model: lead.model,
      status: "interrupted",
      started_at: run.started_at,
      ended_at: run.ended_at ?? run.started_at,
      report_path: null,
      stop_reason: interrupt_reason(lead, flagged),
    });
  }
  clear_interrupt_notices(flagged.filter((record) => !covered.has(record)).map((record) => record.agent_id));
};
