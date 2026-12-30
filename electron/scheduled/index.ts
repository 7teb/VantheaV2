import { powerMonitor } from "electron";
import type { Chat, UserOrigin } from "../../shared/chat.ts";
import { live_run, on_agent_event } from "../agents/live.ts";
import { chat_held } from "../app/notifications.ts";
import { emit } from "../ipc/handle.ts";
import { error_text } from "../storage/coerce.ts";
import { storage_paths } from "../storage/paths.ts";
import { is_active } from "../turn/active.ts";
import { set_follow_up_hook, type FollowUpTurn } from "../turn/run.ts";
import { notify_run_waiting, run_scheduled_task } from "./run.ts";
import { poke_scheduler, start_scheduler, stop_scheduler } from "./scheduler.ts";
import { load_scheduled, on_scheduled_changed, patch_task, scheduled_tasks, scheduled_views, task_of_chat, view_of } from "./store.ts";
import { notify_waiting } from "./toast.ts";

const app_origins: ReadonlySet<UserOrigin> = new Set(["background", "agent_report", "agent_update", "workflow", "auto_resume"]);

let unsubscribe: (() => void)[] = [];

let started = false;

export const load_scheduled_tasks = (): Promise<void> => load_scheduled(storage_paths().scheduled);

const follow_up_of_run = (chat: Chat): FollowUpTurn | null => {
  const opening = chat.messages.findLast((message) => message.role === "user" && !app_origins.has(message.origin));
  const task = opening?.role === "user" && opening.origin === "scheduled" ? task_of_chat(chat.id) : null;
  if (!task) {
    return null;
  }
  const seen = new Set<string>();
  return {
    mode: task.mode,
    watch: (body) => {
      if (body.type !== "tool_approval" || seen.has(body.request.request_id)) {
        return;
      }
      seen.add(body.request.request_id);
      const view = view_of(task);
      if (view) {
        notify_waiting({ task_id: view.id, chat_id: view.chat_id, name: view.name, project_path: view.project_path });
      }
    },
  };
};

export const start_scheduled_tasks = (tools_ready: Promise<void>): void => {
  started = true;
  set_follow_up_hook(follow_up_of_run);
  unsubscribe = [
    () => set_follow_up_hook(null),
    on_scheduled_changed(() => {
      emit("scheduled:changed", scheduled_views());
      poke_scheduler();
    }),
    on_agent_event((event) => {
      if (event.type !== "tool_approval") {
        return;
      }
      const live = live_run(event.run_id);
      if (live) {
        notify_run_waiting(live.chat_id, event.request.request_id);
      }
    }),
  ];
  powerMonitor.on("resume", poke_scheduler);
  powerMonitor.on("unlock-screen", poke_scheduler);
  tools_ready
    .then(() => {
      if (!started) {
        return;
      }
      start_scheduler({
        tasks: scheduled_tasks,
        busy: (task) => is_active(task.chat_id) || chat_held(task.chat_id),
        advance: (task_id, next_run_at) => {
          patch_task(task_id, (task) => ({ ...task, next_run_at }));
        },
        run: (task) => run_scheduled_task(task.id),
      });
    })
    .catch((error: unknown) => console.error(`[scheduled] starting the scheduler after the MCP servers settled failed: ${error_text(error)}`));
};

export const stop_scheduled_tasks = (): void => {
  started = false;
  stop_scheduler();
  powerMonitor.off("resume", poke_scheduler);
  powerMonitor.off("unlock-screen", poke_scheduler);
  for (const stop of unsubscribe) {
    stop();
  }
  unsubscribe = [];
};
