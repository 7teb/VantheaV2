import { useState } from "react";
import type { WorkflowAgentEntry, WorkflowAgentStatus } from "../../../shared/workflow.ts";
import { IconButton } from "../../components/Button.tsx";
import { Tooltip, type TooltipDetail } from "../../components/Tooltip.tsx";
import { CircleAlertIcon, CircleCheckIcon, CircleIcon, CircleSlashIcon, CircleSpinnerIcon, SkipForwardIcon, type IconComponent } from "../../components/icons.tsx";
import { use_t } from "../../i18n/index.ts";
import type { Translate } from "../../i18n/translate.ts";
import { agent_approvals_store, is_waiting } from "../../state/agent-approvals.ts";
import { open_agent_transcript } from "../../state/agent-team.ts";
import { use_store } from "../../state/use-store.ts";
import { skip_workflow_agent } from "../../state/workflows.ts";
import { effort_label } from "../composer/composer-hooks.ts";
import { agent_meta, agent_transcript, can_skip, shown_error } from "./workflow-model.ts";

const status_icons: Record<WorkflowAgentStatus, IconComponent> = {
  starting: CircleIcon,
  running: CircleSpinnerIcon,
  completed: CircleCheckIcon,
  cached: CircleCheckIcon,
  failed: CircleAlertIcon,
  interrupted: CircleAlertIcon,
  skipped: CircleSlashIcon,
  stopped: CircleSlashIcon,
};

const agent_details = (t: Translate, agent: WorkflowAgentEntry): TooltipDetail[] => [
  ...(agent.model ? [{ name: t("workflow.card_model"), value: agent.model, mono: true }] : []),
  ...(agent.effort ? [{ name: t("workflow.card_effort"), value: effort_label(t, agent.effort) }] : []),
  ...(agent.worktree
    ? [{ name: t("workflow.card_worktree"), value: agent.worktree.kept ? t("workflow.card_worktree_kept", { x: agent.worktree.branch }) : agent.worktree.branch, mono: true }]
    : []),
];

type WorkflowAgentRowProps = { run_id: string; agent: WorkflowAgentEntry; now: number };

export const WorkflowAgentRow = ({ run_id, agent, now }: WorkflowAgentRowProps) => {
  const t = use_t();
  const run = agent.agent_run_id;
  const waiting = use_store(agent_approvals_store, (state) => run !== null && agent.status === "running" && is_waiting(state, run));
  const [skipping, set_skipping] = useState(false);
  const [error, set_error] = useState("");
  const transcript = agent_transcript(agent);
  const StatusIcon = status_icons[agent.status];
  const problem = error || shown_error(agent);

  const skip = async () => {
    set_skipping(true);
    const result = await skip_workflow_agent(run_id, agent.index);
    set_error(result.ok ? "" : result.error);
    set_skipping(false);
  };

  return (
    <li className="workflow-agent" data-status={agent.status} data-waiting={waiting || undefined}>
      <Tooltip label={agent.label} details={agent_details(t, agent)} placement="bottom-start">
        <button type="button" className="workflow-agent-main" aria-disabled={transcript === null} onClick={() => transcript && open_agent_transcript(transcript)}>
          <span className="workflow-agent-icon">
            {waiting ? <span className="wait-dot" aria-hidden="true" /> : <StatusIcon className={agent.status === "running" ? "spin" : undefined} />}
          </span>
          <span className="workflow-agent-label">{agent.label}</span>
          <span className="workflow-agent-meta">{agent_meta(t, agent, now, waiting)}</span>
        </button>
      </Tooltip>
      {can_skip(agent) && (
        <IconButton size="sm" className="workflow-agent-skip" label={t("workflow.skip_agent")} disabled={skipping} onClick={() => void skip()}>
          <SkipForwardIcon />
        </IconButton>
      )}
      {problem && <div className="workflow-agent-error">{problem}</div>}
    </li>
  );
};
