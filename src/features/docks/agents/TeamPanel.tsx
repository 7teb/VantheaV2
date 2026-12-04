import { useState } from "react";
import type { AgentSummary } from "../../../../shared/ipc/work.ts";
import { Button, IconButton } from "../../../components/Button.tsx";
import { Collapsible } from "../../../components/Collapsible.tsx";
import { ArrowLeftIcon, CircleStopIcon } from "../../../components/icons.tsx";
import { use_t } from "../../../i18n/index.ts";
import { close_team, stop_team } from "../../../state/agent-team.ts";
import { DockPanel, DockTitle } from "../DockPanel.tsx";
import { AgentEntry } from "./AgentEntry.tsx";
import { member_status, team_line, team_running } from "./team-meta.ts";
import { StopAllDialog } from "./StopAllDialog.tsx";
import "../background/BackgroundDock.css";
import "./agents.css";
import "./team.css";

type TeamSectionProps = { label: string; members: AgentSummary[]; now: number; open: boolean };

const TeamSection = ({ label, members, now, open }: TeamSectionProps) => {
  if (members.length === 0) {
    return null;
  }
  return (
    <Collapsible
      className="bg-section"
      default_open={open}
      header={
        <>
          <span className="section-label">{label}</span>
          <span className="bg-section-count">{members.length}</span>
        </>
      }
    >
      <div className="bg-section-list">
        {members.map((member) => (
          <AgentEntry key={member.agent_id} agent={member} now={now} />
        ))}
      </div>
    </Collapsible>
  );
};

type TeamPanelProps = { lead: AgentSummary | null; members: AgentSummary[]; now: number };

export const TeamPanel = ({ lead, members, now }: TeamPanelProps) => {
  const t = use_t();
  const [stopping, set_stopping] = useState(false);
  const [error, set_error] = useState("");
  const [confirming, set_confirming] = useState(false);
  const running = members.filter((member) => member_status(member) === "running");
  const finished = members.filter((member) => member_status(member) !== "running");

  const stop = async () => {
    set_stopping(true);
    const result = await stop_team(lead, members);
    set_error(result.ok ? "" : result.error);
    set_stopping(false);
  };

  return (
    <DockPanel
      title={
        <div className="agent-head">
          <IconButton label={t("agent.back")} onClick={close_team}>
            <ArrowLeftIcon />
          </IconButton>
          <DockTitle label={lead?.name ?? t("team.main")} meta={team_line(t, members)} />
        </div>
      }
      close_label={t("background.close")}
      actions={
        team_running(lead, members) && (
          <Button variant="ghost" icon={<CircleStopIcon />} disabled={stopping} onClick={() => (lead ? void stop() : set_confirming(true))}>
            {t(lead ? "team.stop" : "team.main_stop")}
          </Button>
        )
      }
    >
      {error && <div className="agent-panel-error">{error}</div>}
      {lead === null && <StopAllDialog open={confirming} running={running.length} on_confirm={() => void stop()} on_close={() => set_confirming(false)} />}
      <div className="dock-scroll agent-scroll">
        {lead && (
          <div className="team-lead">
            <AgentEntry agent={lead} now={now} stoppable={false} />
          </div>
        )}
        <TeamSection label={t("background.section_running")} members={running} now={now} open />
        <TeamSection label={t("background.section_finished")} members={finished} now={now} open={finished.length <= 6} />
      </div>
    </DockPanel>
  );
};
