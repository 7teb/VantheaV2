import { useState } from "react";
import type { AgentSummary } from "../../../../shared/ipc/work.ts";
import { find_model } from "../../../../shared/models.ts";
import { IconButton } from "../../../components/Button.tsx";
import { ChevronRightIcon, CircleStopIcon, CritterIcon } from "../../../components/icons.tsx";
import { use_t } from "../../../i18n/index.ts";
import { open_team, stop_team } from "../../../state/agent-team.ts";
import { models_store } from "../../../state/models.ts";
import { use_store } from "../../../state/use-store.ts";
import { effort_label } from "../../composer/composer-hooks.ts";
import { run_duration } from "./agent-meta.ts";
import { member_status, team_line, team_running } from "./team-meta.ts";
import { StopAllDialog } from "./StopAllDialog.tsx";
import { TeamCrew } from "./TeamCrew.tsx";
import "./agents.css";

type TeamEntryProps = { lead: AgentSummary | null; members: AgentSummary[]; now: number };

export const TeamEntry = ({ lead, members, now }: TeamEntryProps) => {
  const t = use_t();
  const catalog = use_store(models_store, (state) => state.catalog);
  const [stopping, set_stopping] = useState(false);
  const [error, set_error] = useState("");
  const [confirming, set_confirming] = useState(false);
  const running = team_running(lead, members);
  const latest = lead?.runs.at(-1);
  const model = lead ? (find_model(catalog, lead.model)?.label ?? lead.model) : "";
  const meta = lead ? [t("agent.profile_lead"), lead.topic, model, lead.effort ? effort_label(t, lead.effort) : ""].filter(Boolean).join(" · ") : "";

  const stop = async () => {
    set_stopping(true);
    const result = await stop_team(lead, members);
    set_error(result.ok ? "" : result.error);
    set_stopping(false);
  };

  return (
    <section className="agent-entry" data-running={running}>
      <header className="agent-entry-head">
        <CritterIcon name={lead?.name ?? null} running={lead ? member_status(lead) === "running" : running} />
        <span className="agent-entry-name">{lead?.name ?? t("team.main")}</span>
        <span className="agent-entry-meta">{meta}</span>
        {running && (
          <IconButton size="sm" label={t(lead ? "team.stop" : "team.main_stop")} disabled={stopping} onClick={() => (lead ? void stop() : set_confirming(true))}>
            <CircleStopIcon />
          </IconButton>
        )}
      </header>
      {lead === null && <StopAllDialog open={confirming} running={members.filter((member) => member_status(member) === "running").length} on_confirm={() => void stop()} on_close={() => set_confirming(false)} />}
      {error && <div className="agent-entry-error">{error}</div>}
      <ul className="agent-runs">
        <li>
          <button type="button" className="agent-run team-run" aria-label={t("team.open")} onClick={() => open_team(lead?.agent_id ?? null)}>
            <TeamCrew members={members} />
            <span className="agent-run-prompt">{team_line(t, members)}</span>
            <span className="agent-run-meta">{latest ? run_duration(latest, now) : ""}</span>
            <ChevronRightIcon className="agent-run-chevron" />
          </button>
        </li>
      </ul>
    </section>
  );
};
