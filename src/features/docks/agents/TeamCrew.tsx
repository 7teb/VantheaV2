import type { AgentSummary } from "../../../../shared/ipc/work.ts";
import { CritterIcon } from "../../../components/icons.tsx";
import { use_t } from "../../../i18n/index.ts";
import { crew_order, member_status } from "./team-meta.ts";
import "./team.css";

const crew_limit = 6;

export const TeamCrew = ({ members }: { members: AgentSummary[] }) => {
  const t = use_t();
  const shown = crew_order(members).slice(0, crew_limit);
  const rest = members.length - shown.length;
  return (
    <span className="team-crew" aria-hidden="true">
      {shown.map((member) => {
        const status = member_status(member);
        return (
          <span key={member.agent_id} className="team-crew-member" data-status={status}>
            <CritterIcon name={member.name} running={status === "running"} />
          </span>
        );
      })}
      {rest > 0 && <span className="team-crew-more">{t("team.more", { n: rest })}</span>}
    </span>
  );
};
