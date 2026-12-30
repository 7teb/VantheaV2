import type { RefObject } from "react";
import { IconButton } from "../../components/Button.tsx";
import { CircleAlertIcon, CircleSpinnerIcon, CloseIcon, CornerDownRightIcon, PaperclipIcon, PencilIcon, TrashIcon } from "../../components/icons.tsx";
import { Tooltip } from "../../components/Tooltip.tsx";
import { trap_tab } from "../../components/use-layer.ts";
import { use_t } from "../../i18n/index.ts";
import { queue_of, type QueuedMessage } from "../../state/chat-drafts.ts";
import { entry_planning } from "../../state/chat-view-reduce.ts";
import { chat_view_store } from "../../state/chat-view.ts";
import { composer_store, discard_queued, edit_queued, send_queued, steer_queued } from "../../state/composer.ts";
import { use_store } from "../../state/use-store.ts";
import { attachment_thumb_src } from "../chat/media.ts";
import { ComposerPopover } from "./ComposerPopover.tsx";
import "./QueueMenu.css";

type QueueRowProps = { chat_id: string; entry: QueuedMessage; busy: boolean; steers_plan: boolean; on_edited: () => void };

const QueueRow = ({ chat_id, entry, busy, steers_plan, on_edited }: QueueRowProps) => {
  const t = use_t();
  const waiting = entry.steering || entry.after_compaction;
  const edit = () => {
    edit_queued(chat_id, entry.id);
    on_edited();
  };

  return (
    <li>
      {entry.text && <div className="queue-text">{entry.text}</div>}
      {entry.attachments.map((file) => (
        <div key={file.id} className="queue-file">
          {file.kind === "image" ? <img src={attachment_thumb_src(file)} alt="" /> : <PaperclipIcon />}
          <span>{file.name}</span>
        </div>
      ))}
      <div className="queue-actions">
        {!entry.steering && (
          <>
            <IconButton label={t("composer.queued_edit")} size="sm" onClick={edit}>
              <PencilIcon />
            </IconButton>
            <IconButton label={t("composer.queued_discard")} size="sm" onClick={() => discard_queued(chat_id, entry.id)}>
              <TrashIcon />
            </IconButton>
          </>
        )}
        {entry.steer_failed && (
          <Tooltip label={t("composer.queued_not_sent_hint")}>
            <span className="queue-state" data-failed>
              <CircleAlertIcon />
              {t("composer.queued_not_sent")}
            </span>
          </Tooltip>
        )}
        {waiting && (
          <span className="queue-state" role="status">
            <CircleSpinnerIcon className="spin" />
            {t(entry.steering ? "composer.queued_waiting" : "composer.queued_after_compaction")}
          </span>
        )}
        {!waiting && (!busy || !entry.plan || steers_plan) && (
          <button type="button" className="steer-button" onClick={() => void (busy ? steer_queued(chat_id, entry.id) : send_queued(chat_id, entry.id))}>
            {busy && <CornerDownRightIcon />}
            <span>{t(busy ? "composer.queued_steer" : "composer.queued_send")}</span>
          </button>
        )}
      </div>
    </li>
  );
};

type QueueMenuProps = { chat_id: string; busy: boolean; open: boolean; trigger: RefObject<HTMLButtonElement | null>; on_close: () => void };

export const QueueMenu = ({ chat_id, busy, open, trigger, on_close }: QueueMenuProps) => {
  const t = use_t();
  const queue = use_store(composer_store, (state) => queue_of(state, chat_id));
  const compacting = use_store(composer_store, (state) => Boolean(state.compacting[chat_id]));
  const planning = use_store(chat_view_store, (state) => entry_planning(state.entries[chat_id]));

  return (
    <ComposerPopover
      open={open && queue.length > 0}
      label={t("composer.queued_label")}
      focus="menu"
      keep={(target) => trigger.current?.contains(target) ?? false}
      on_close={on_close}
      on_key_down={(event) => trap_tab(event.currentTarget, event)}
    >
      <div className="queue-menu">
        <div className="queue-head">
          <span>{t("composer.queued_label")}</span>
          <span className="queue-count">{queue.length}</span>
          <IconButton label={t("common.close")} size="sm" onClick={on_close}>
            <CloseIcon />
          </IconButton>
        </div>
        <ul className="queue-rows">
          {queue.map((entry) => (
            <QueueRow key={entry.id} chat_id={chat_id} entry={entry} busy={busy} steers_plan={planning || compacting} on_edited={on_close} />
          ))}
        </ul>
      </div>
    </ComposerPopover>
  );
};
