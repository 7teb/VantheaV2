import { memo, useState } from "react";
import type { AgentNote } from "../../../shared/agent-notes.ts";
import { class_names } from "../../components/class-names.ts";
import { CollapsibleBody } from "../../components/Collapsible.tsx";
import { AgentMessageIcon, ChevronRightIcon, CritterIcon, ShieldAlertIcon } from "../../components/icons.tsx";
import { Markdown } from "../../components/Markdown.tsx";
import { use_t } from "../../i18n/index.ts";
import type { MessageKey } from "../../i18n/translate.ts";
import { agents_store } from "../../state/agents.ts";
import { use_store } from "../../state/use-store.ts";
import "../tools/tools.css";
import "./AgentNoteRow.css";

const status_keys: Partial<Record<string, MessageKey>> = {
  failed: "agent.status_failed",
  cancelled: "agent.status_cancelled",
  interrupted: "agent.status_interrupted",
};

const alert_keys: Partial<Record<string, MessageKey>> = {
  blocked: "chat.peer_alert_blocked",
};

const labels: Record<AgentNote["kind"], MessageKey> = {
  report: "chat.agent_report_from",
  update: "chat.agent_update_from",
  alert: "chat.peer_alert_from",
};

const NoteIcon = ({ note }: { note: AgentNote }) => {
  if (note.kind === "report") {
    return <CritterIcon name={note.name || note.agent_id} />;
  }
  if (note.kind === "update") {
    return <AgentMessageIcon plain />;
  }
  return <ShieldAlertIcon plain />;
};

export const AgentNoteRow = memo(({ note }: { note: AgentNote }) => {
  const t = use_t();
  const [open, set_open] = useState(false);
  const [seen, set_seen] = useState(false);
  const from_lead = use_store(agents_store, (state) => note.kind === "update" && state.agents.some((agent) => agent.agent_id === note.agent_id && agent.profile === "lead"));
  const label = from_lead ? "chat.lead_update_from" : labels[note.kind];
  const status = note.kind === "alert" ? alert_keys[note.status] : status_keys[note.status];
  const expandable = note.kind !== "report" && note.body.trim().length > 0;
  if (open && !seen) {
    set_seen(true);
  }
  return (
    <div className="agent-note tool-row enter-fade-up" data-status={note.status} data-open={expandable && open}>
      <button type="button" className="tool-row-head" aria-expanded={expandable ? open : undefined} disabled={!expandable} onClick={() => set_open(!open)}>
        <span className="tool-row-icon">
          <NoteIcon note={note} />
        </span>
        <span className="tool-row-label">{t(label, { x: note.name || note.agent_id })}</span>
        {status && <span className={class_names("tool-row-status", (note.status === "failed" || note.status === "blocked") && "is-failed")}>{t(status)}</span>}
        {expandable && <ChevronRightIcon className="tool-row-chevron" />}
      </button>
      {expandable && (
        <CollapsibleBody open={open}>
          <div className="agent-note-body">{seen && <Markdown text={note.body} className="agent-note-markdown" />}</div>
        </CollapsibleBody>
      )}
    </div>
  );
});
