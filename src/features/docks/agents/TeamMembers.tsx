import type { AgentSummary } from "../../../../shared/ipc/work.ts";
import { CheckIcon, CritterIcon } from "../../../components/icons.tsx";
import { use_t } from "../../../i18n/index.ts";
import { agent_approvals_store, is_waiting } from "../../../state/agent-approvals.ts";
import { select_agent_run } from "../../../state/agents.ts";
import { use_store } from "../../../state/use-store.ts";
import { agent_status_keys } from "../../tools/background-status.ts";
import { run_duration, run_meta } from "./agent-meta.ts";
import { crew_order } from "./team-meta.ts";

const shown_members = 6;

const MemberRow = ({ agent, now }: { agent: AgentSummary; now: number }) => {
  const t = use_t();
  const run = agent.runs.at(-1);
  const waiting = use_store(agent_approvals_store, (state) => run?.status === "running" && is_waiting(state, run.run_id));
  if (!run) {
    return null;
  }
  const value = () => {
    switch (run.status) {
      case "running":
        return run_meta(t, run, waiting, now);
      case "completed":
        return (
          <>
            <CheckIcon />
            {run_duration(run, now)}
          </>
        );
      default:
        return t(agent_status_keys[run.status]);
    }
  };
  return (
    <li>
      <button type="button" className="agent-run team-member" data-status={run.status} data-waiting={waiting} onClick={() => select_agent_run({ agent_id: agent.agent_id, run_id: run.run_id })}>
        <CritterIcon name={agent.name} running={run.status === "running"} />
        <span className="team-member-name">{agent.name}</span>
        <span className="team-member-topic">{agent.topic}</span>
        <span className="agent-run-meta">{value()}</span>
      </button>
    </li>
  );
};

type TeamMembersProps = { members: AgentSummary[]; now: number; on_more: () => void };

export const TeamMembers = ({ members, now, on_more }: TeamMembersProps) => {
  const t = use_t();
  const rest = members.length - shown_members;
  return (
    <ul className="agent-runs">
      {crew_order(members)
        .slice(0, shown_members)
        .map((member) => (
          <MemberRow key={member.agent_id} agent={member} now={now} />
        ))}
      {rest > 0 && (
        <li>
          <button type="button" className="agent-run team-more" onClick={on_more}>
            {t("team.more", { n: rest })}
          </button>
        </li>
      )}
    </ul>
  );
};
