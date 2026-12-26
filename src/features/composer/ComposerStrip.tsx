import type { RefObject } from "react";
import type { ContextUsage } from "../../../shared/chat.ts";
import { CircleAlertIcon, NavFolderIcon, QueuedIcon } from "../../components/icons.tsx";
import { ProgressRing } from "../../components/ProgressRing.tsx";
import { compact_tokens } from "../../components/token-count.ts";
import { Tooltip } from "../../components/Tooltip.tsx";
import { use_t } from "../../i18n/index.ts";
import { queue_of } from "../../state/chat-drafts.ts";
import { close_panel, composer_panel_store, open_panel } from "../../state/composer-panel.ts";
import { composer_store } from "../../state/composer.ts";
import { settings_store } from "../../state/settings.ts";
import { use_store } from "../../state/use-store.ts";
import { project_path_label } from "../sidebar/sidebar-model.ts";
import { use_shown_context } from "./composer-hooks.ts";

type ContextButtonProps = { usage: ContextUsage; draft_key: string };

const ContextButton = ({ usage, draft_key }: ContextButtonProps) => {
  const t = use_t();
  const open = use_store(composer_panel_store, (panel) => panel?.key === draft_key && panel.panel === "context");
  const ratio = Math.min(1, usage.used / usage.limit);
  const percent = Math.round(ratio * 100);
  const label = t("composer.context_usage", { used: compact_tokens(usage.used), limit: compact_tokens(usage.limit), percent });
  return (
    <Tooltip label={label}>
      <button
        type="button"
        className="composer-strip-button composer-strip-context"
        aria-expanded={open}
        aria-label={label}
        data-level={percent >= 90 ? "high" : undefined}
        onClick={() => (open ? close_panel(draft_key, "context") : open_panel(draft_key, "context"))}
      >
        <ProgressRing ratio={ratio} size={16} />
        <span>{percent}%</span>
      </button>
    </Tooltip>
  );
};

type QueueControl = { open: boolean; trigger: RefObject<HTMLButtonElement | null>; on_toggle: () => void };

const QueueButton = ({ chat_id, open, trigger, on_toggle }: QueueControl & { chat_id: string }) => {
  const t = use_t();
  const queue = use_store(composer_store, (state) => queue_of(state, chat_id));
  if (queue.length === 0) {
    return null;
  }
  const failed = queue.some((entry) => entry.steer_failed);
  return (
    <button ref={trigger} type="button" className="composer-strip-button composer-strip-queue" data-failed={failed || undefined} aria-haspopup="dialog" aria-expanded={open} onClick={on_toggle}>
      {failed ? <CircleAlertIcon /> : <QueuedIcon />}
      <span>{failed ? t("composer.queued_not_sent") : t("composer.queue_waiting", { n: queue.length })}</span>
    </button>
  );
};

type ComposerStripProps = { chat_id: string | null; project_path: string; draft_key: string; queue: QueueControl };

export const ComposerStrip = ({ chat_id, project_path, draft_key, queue }: ComposerStripProps) => {
  const projects = use_store(settings_store, (view) => view?.projects ?? null);
  const { usage } = use_shown_context(chat_id);
  const folder = project_path ? project_path_label(projects ?? [], project_path) : null;
  const measured = usage && usage.limit > 0 ? usage : null;

  return (
    <div className="composer-strip">
      {chat_id !== null && <QueueButton chat_id={chat_id} {...queue} />}
      {folder && (
        <Tooltip label={project_path}>
          <span className="composer-strip-item">
            <NavFolderIcon />
            <span className="composer-strip-name">{folder}</span>
          </span>
        </Tooltip>
      )}
      {measured && <ContextButton usage={measured} draft_key={draft_key} />}
    </div>
  );
};
