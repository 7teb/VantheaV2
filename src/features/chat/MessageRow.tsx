import { memo, useState } from "react";
import { CollapsibleBody } from "../../components/Collapsible.tsx";
import { AgentMessageIcon, ChevronRightIcon } from "../../components/icons.tsx";
import { MessageText } from "./MessageText.tsx";
import "./AgentNoteRow.css";
import "../tools/tools.css";

type MessageRowProps = { label: string; kind: string; text: string };

export const MessageRow = memo(({ label, kind, text }: MessageRowProps) => {
  const [open, set_open] = useState(false);
  const [seen, set_seen] = useState(false);
  const expandable = text.trim().length > 0;
  if (open && !seen) {
    set_seen(true);
  }
  return (
    <div className="agent-note tool-row enter-fade-up" data-open={expandable && open}>
      <button type="button" className="tool-row-head" aria-expanded={expandable ? open : undefined} disabled={!expandable} onClick={() => set_open(!open)}>
        <span className="tool-row-icon">
          <AgentMessageIcon plain />
        </span>
        <span className="tool-row-label">{label}</span>
        {expandable && <ChevronRightIcon className="tool-row-chevron" />}
      </button>
      {expandable && <CollapsibleBody open={open}>{seen && <MessageText kind={kind} text={text} />}</CollapsibleBody>}
    </div>
  );
});
