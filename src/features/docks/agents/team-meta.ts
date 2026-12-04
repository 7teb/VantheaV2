import type { AgentRunStatus, AgentSummary } from "../../../../shared/ipc/work.ts";
import type { Translate } from "../../../i18n/translate.ts";

export const member_status = (agent: AgentSummary): AgentRunStatus => agent.runs.at(-1)?.status ?? "completed";

const status_order: Record<AgentRunStatus, number> = { running: 0, failed: 1, interrupted: 2, cancelled: 3, completed: 4 };

export const crew_order = (members: AgentSummary[]): AgentSummary[] => [...members].sort((left, right) => status_order[member_status(left)] - status_order[member_status(right)]);

export const team_of = (agents: AgentSummary[], lead_id: string): AgentSummary[] => agents.filter((agent) => agent.lead_id === lead_id);

export const team_running = (lead: AgentSummary | null, members: AgentSummary[]): boolean => [...(lead ? [lead] : []), ...members].some((agent) => member_status(agent) === "running");

export const team_line = (t: Translate, members: AgentSummary[]): string => {
  const statuses = members.map(member_status);
  const running = statuses.filter((status) => status === "running").length;
  const failed = statuses.filter((status) => status === "failed" || status === "interrupted").length;
  const done = statuses.filter((status) => status === "completed").length;
  return [
    t(members.length === 1 ? "team.size_one" : "team.size_other", { n: members.length }),
    running > 0 ? t(running === 1 ? "team.running_one" : "team.running_other", { n: running }) : "",
    failed > 0 ? t("team.failed", { n: failed }) : "",
    done > 0 && running > 0 ? t("team.done", { n: done }) : "",
  ]
    .filter(Boolean)
    .join(" · ");
};

export const name_path = (lead_name: string | undefined, name: string): string => (lead_name ? `${lead_name} › ${name}` : name);
