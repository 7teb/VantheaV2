import type { AgentProfile, AgentRunStatus, AgentRunSummary, AgentSummary } from "../../../../shared/ipc/work.ts";
import { find_model, type ModelCatalog } from "../../../../shared/models.ts";
import { CircleAlertIcon, CircleCheckIcon, CircleSlashIcon, CircleSpinnerIcon, type IconComponent } from "../../../components/icons.tsx";
import type { MessageKey, Translate } from "../../../i18n/index.ts";
import { format_duration } from "../../tools/tool-summary.ts";

export const status_icons: Record<AgentRunStatus, IconComponent> = {
  running: CircleSpinnerIcon,
  completed: CircleCheckIcon,
  failed: CircleAlertIcon,
  cancelled: CircleSlashIcon,
  interrupted: CircleAlertIcon,
};

export const profile_labels: Record<AgentProfile, MessageKey> = {
  explore: "agent.profile_explore",
  worker: "agent.profile_worker",
  lead: "agent.profile_lead",
};

export const agent_model_label = (catalog: ModelCatalog | null, agent: AgentSummary): string => {
  const label = find_model(catalog, agent.model)?.label ?? agent.model;
  return agent.fast ? `${label} Fast` : label;
};

type Timed = Pick<AgentRunSummary, "started_at" | "ended_at">;

export const run_duration = (run: Timed, now: number): string => {
  const end = run.ended_at ? Date.parse(run.ended_at) : now;
  return format_duration(Math.max(0, end - Date.parse(run.started_at)));
};

export const run_meta = (t: Translate, run: AgentRunSummary, waiting: boolean, now: number): string => {
  if (waiting) {
    return t("agent.waiting_approval");
  }
  if (run.status === "running" && run.open_questions > 0) {
    return t(run.open_questions === 1 ? "agent.open_questions_one" : "agent.open_questions_other", { n: run.open_questions });
  }
  return run_duration(run, now);
};

export const first_line = (text: string) => text.trim().split("\n", 1)[0] ?? "";
