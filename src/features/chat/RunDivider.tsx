import { useState, type ReactNode } from "react";
import type { UserMessage } from "../../../shared/chat.ts";
import { class_names } from "../../components/class-names.ts";
import { CollapsibleBody } from "../../components/Collapsible.tsx";
import { ChevronRightIcon, ScheduledIcon } from "../../components/icons.tsx";
import { use_language, use_t } from "../../i18n/index.ts";
import { clock_label } from "../scheduled/scheduled-time.ts";
import "./ScheduledRun.css";

export const use_lazy_open = () => {
  const [open, set_open] = useState(false);
  const [mounted, set_mounted] = useState(false);
  const toggle = () => {
    set_mounted(true);
    set_open(!open);
  };
  return { open, mounted, toggle, closed: () => set_mounted(false) };
};

type RunDividerProps = {
  label: string;
  open: boolean;
  expandable: boolean;
  on_toggle: () => void;
  on_closed: () => void;
  className?: string;
  group?: boolean;
  children?: ReactNode;
};

export const RunDivider = ({ label, open, expandable, on_toggle, on_closed, className, group = false, children }: RunDividerProps) => (
  <div className={class_names("origin-note", "run-divider", "enter-fade-up", className)} data-origin="scheduled" data-group={group || undefined} data-open={open}>
    <div className="run-divider-line">
      <button type="button" className="run-divider-head" disabled={!expandable} aria-expanded={expandable ? open : undefined} onClick={on_toggle}>
        <ScheduledIcon />
        <span>{label}</span>
        {expandable && <ChevronRightIcon className="run-divider-chevron" />}
      </button>
    </div>
    {expandable && (
      <CollapsibleBody open={open} on_closed={on_closed}>
        {children}
      </CollapsibleBody>
    )}
  </div>
);

export const ScheduledRunNote = ({ message }: { message: UserMessage }) => {
  const t = use_t();
  const language = use_language();
  return (
    <div className="origin-note run-divider enter-fade-up" data-origin="scheduled">
      <div className="run-divider-line">
        <span className="run-divider-head">
          <ScheduledIcon />
          <span>{t("chat.origin_scheduled", { time: clock_label(message.created_at, Date.now(), language) })}</span>
        </span>
      </div>
    </div>
  );
};
