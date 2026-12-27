import { useMemo, useState } from "react";
import type { ScheduledTaskView } from "../../../shared/scheduled.ts";
import { IconButton } from "../../components/Button.tsx";
import { Floating } from "../../components/Floating.tsx";
import { ChevronRightIcon, CircleSpinnerIcon, PauseIcon, PlayIcon, PlusIcon } from "../../components/icons.tsx";
import { Tooltip } from "../../components/Tooltip.tsx";
import { use_minute_clock } from "../../components/use-clock.ts";
import { trap_tab } from "../../components/use-layer.ts";
import { use_language, use_t } from "../../i18n/index.ts";
import { row_status } from "../../state/chat-marks-rules.ts";
import { chat_marks_store } from "../../state/chat-marks.ts";
import { chats_store } from "../../state/chats.ts";
import { run_scheduled_now, scheduled_store, set_scheduled_enabled } from "../../state/scheduled.ts";
import { settings_store } from "../../state/settings.ts";
import { open_chat, open_scheduled, ui_store } from "../../state/ui.ts";
import { use_store } from "../../state/use-store.ts";
import { ipc_error_text } from "../settings/panes/ipc-error.ts";
import { StatusMark } from "../sidebar/StatusMark.tsx";
import { chat_label, project_path_label } from "../sidebar/sidebar-model.ts";
import { agenda_day, by_next_run, next_label } from "./agenda.ts";
import { clock_time } from "./scheduled-time.ts";
import { ScheduledDialog } from "./ScheduledDialog.tsx";

type QuickTaskProps = { task: ScheduledTaskView; now: number; on_close: () => void };

const QuickTask = ({ task, now, on_close }: QuickTaskProps) => {
  const t = use_t();
  const language = use_language();
  const chat = use_store(chats_store, (state) => state.list.find((entry) => entry.id === task.chat_id));
  const projects = use_store(settings_store, (state) => state?.projects);
  const [pending, set_pending] = useState(false);
  const [error, set_error] = useState("");
  const project_path = chat?.project_path ?? task.project_path;
  const day = agenda_day(task, now, language, t);

  const act = async (channel: "run_now" | "set_enabled", change: () => Promise<void>) => {
    set_pending(true);
    set_error("");
    try {
      await change();
    } catch (failure) {
      console.error(`[scheduled] scheduled:${channel} failed for task ${task.id}`, failure);
      set_error(t(channel === "run_now" ? "scheduled.run_failed" : "scheduled.save_failed", { x: ipc_error_text(failure) }));
    } finally {
      set_pending(false);
    }
  };

  const time = () => {
    if (task.running) {
      return <CircleSpinnerIcon className="spin" />;
    }
    return task.enabled ? clock_time(task.next_run_at, language) : <PauseIcon />;
  };

  return (
    <li className="agenda-quick-item" data-active={task.enabled || task.running}>
      <button
        type="button"
        className="agenda-quick-chat"
        onClick={() => {
          on_close();
          open_chat(task.chat_id, project_path);
        }}
      >
        <span className="agenda-quick-time">{time()}</span>
        <span className="agenda-quick-text">
          <span className="agenda-quick-name">{chat_label(t, chat?.title || task.name)}</span>
          <span className="agenda-quick-day">{project_path ? `${day} · ${project_path_label(projects ?? [], project_path)}` : day}</span>
        </span>
      </button>
      {task.enabled && !task.running && (
        <IconButton size="sm" label={t("scheduled.run_now")} disabled={pending || chat?.streaming} onClick={() => void act("run_now", () => run_scheduled_now(task.id))}>
          <PlayIcon />
        </IconButton>
      )}
      <IconButton
        size="sm"
        label={t(task.enabled ? "scheduled.pause_action" : "scheduled.resume_action")}
        disabled={pending}
        onClick={() => void act("set_enabled", () => set_scheduled_enabled(task.id, !task.enabled))}
      >
        {task.enabled ? <PauseIcon /> : <PlayIcon />}
      </IconButton>
      {error && <span role="alert">{error}</span>}
    </li>
  );
};

export const AgendaPeek = () => {
  const t = use_t();
  const language = use_language();
  const now = use_minute_clock();
  const collapsed = use_store(ui_store, (state) => state.sidebar_collapsed);
  const items = use_store(scheduled_store, (state) => state.items);
  const ordered = useMemo(() => [...items].sort(by_next_run), [items]);
  const waiting = use_store(chat_marks_store, (marks) => items.some((task) => task.running && row_status(marks[task.chat_id], true) === "waiting"));
  const [anchor, set_anchor] = useState<HTMLButtonElement | null>(null);
  const [open, set_open] = useState(false);
  const [creating, set_creating] = useState(false);
  const next = ordered[0];
  const next_title = use_store(chats_store, (state) => (next ? state.list.find((chat) => chat.id === next.chat_id)?.title : undefined));

  if (open && (collapsed || !next)) {
    set_open(false);
  }
  const close = () => set_open(false);

  const hint = () => {
    if (!next?.enabled || next.running) {
      return t("scheduled.peek");
    }
    return `${chat_label(t, next_title || next.name)} · ${agenda_day(next, now, language, t)} ${clock_time(next.next_run_at, language)}`;
  };

  const mark = () => {
    if (next?.running) {
      return <StatusMark status={waiting ? "waiting" : "running"} />;
    }
    return next?.enabled ? next_label(next.next_run_at, now, language) : <PauseIcon />;
  };

  return (
    <>
      {next && (
        <Tooltip label={hint()} placement="right-center">
          <button ref={set_anchor} type="button" className="agenda-peek" aria-expanded={open} aria-haspopup="dialog" aria-label={`${t("scheduled.peek")} · ${hint()}`} onClick={() => set_open(!open)}>
            {mark()}
            <ChevronRightIcon />
          </button>
        </Tooltip>
      )}
      <Floating open={open} anchor={anchor} placement="right-start" on_close={close} label={t("scheduled.peek")} role="dialog" className="agenda-pop" on_key_down={(event) => trap_tab(event.currentTarget, event)}>
        <div className="agenda-quick-head">
          <span>{t("scheduled.peek")}</span>
          <IconButton
            size="sm"
            label={t("scheduled.new")}
            onClick={() => {
              close();
              set_creating(true);
            }}
          >
            <PlusIcon />
          </IconButton>
        </div>
        <ul className="agenda-quick-list">
          {ordered.map((task) => (
            <QuickTask key={task.id} task={task} now={now} on_close={close} />
          ))}
        </ul>
        <button
          type="button"
          className="agenda-all"
          onClick={() => {
            close();
            open_scheduled();
          }}
        >
          {t("scheduled.all")}
          <ChevronRightIcon />
        </button>
      </Floating>
      <ScheduledDialog open={creating} task={null} on_close={() => set_creating(false)} />
    </>
  );
};
