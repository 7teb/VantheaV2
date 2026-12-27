import type { StartedAgent } from "../../../shared/tool-view.ts";
import { CritterIcon } from "../../components/icons.tsx";
import { use_t } from "../../i18n/index.ts";
import { agent_approvals_store, is_waiting } from "../../state/agent-approvals.ts";
import { open_agent } from "../../state/agent-team.ts";
import { find_run } from "../../state/agents-reduce.ts";
import { agents_store } from "../../state/agents.ts";
import { use_store } from "../../state/use-store.ts";
import { agent_status_keys } from "./background-status.ts";
import type { BodyProps } from "./body-types.ts";
import "./bodies-agents.css";

const StartedRow = ({ agent }: { agent: StartedAgent }) => {
  const t = use_t();
  const status = use_store(agents_store, (state) => find_run(state.agents, agent)?.run.status ?? null);
  const waiting = use_store(agent_approvals_store, (state) => is_waiting(state, agent.run_id));
  return (
    <li>
      <button type="button" className="started-agent" data-waiting={waiting || undefined} data-status={status ?? undefined} onClick={() => open_agent({ agent_id: agent.agent_id, run_id: agent.run_id }, agent.lead)}>
        <CritterIcon name={agent.name} running={status === "running"} />
        <span className="started-agent-name">{agent.name}</span>
        <span className="started-agent-topic">{agent.topic}</span>
        <span className="started-agent-status">{waiting ? t("agent.waiting_approval") : status && t(agent_status_keys[status])}</span>
      </button>
    </li>
  );
};

export const AgentsBody = ({ view }: BodyProps<"agents">) => (
  <ul className="started-agents">
    {view.agents.map((agent) => (
      <StartedRow key={agent.run_id} agent={agent} />
    ))}
  </ul>
);
