import { report_event_text, update_event_text } from "../../shared/agent-notes.ts";
import type { UserOrigin } from "../../shared/chat.ts";
import type { BackgroundTask } from "../../shared/ipc/work.ts";
import { hold_update, report_seconds, type AgentNotice, type AgentReport, type AgentUpdate } from "../agents/reports.ts";
import { background_event_text } from "../background/event-text.ts";
import { result_was_read } from "../background/manager.ts";
import { client_connected, on_client_gone, on_client_presence, type ClientId } from "../ipc/clients.ts";
import type { OutputView } from "../shell/output.ts";
import { user_stopped } from "../turn/active.ts";
import { start_internal_turn } from "../turn/run.ts";
import type { TurnNote } from "../turn/session.ts";

type PendingEvent = { origin: Extract<UserOrigin, "background" | "agent_report" | "agent_update" | "workflow">; text: string; task_id?: string; update?: AgentUpdate };

const pending = new Map<string, PendingEvent[]>();

const delivering = new Set<string>();

const undelivered = new WeakSet<PendingEvent>();

const change_listeners = new Set<() => void>();

const announce_change = () => {
  for (const listener of [...change_listeners]) {
    listener();
  }
};

export const on_pending_events_changed = (listener: () => void): (() => void) => {
  change_listeners.add(listener);
  return () => {
    change_listeners.delete(listener);
  };
};

const waiting_events = (chat_id: string): PendingEvent[] => (pending.get(chat_id) ?? []).filter((event) => !undelivered.has(event));

export const requeue_kept_events = (chat_id: string): void => pending.get(chat_id)?.forEach((event) => undelivered.delete(event));

const holds = new Map<ClientId, string[]>();

let held = new Set<string>();

export const agent_event_text = (report: AgentReport): string =>
  report_event_text({
    agent_id: report.agent_id,
    run_id: report.run_id,
    name: report.name,
    model: report.model,
    profile: report.profile,
    status: report.status,
    seconds: report_seconds(report),
    report_path: report.report_path,
    report_error: report.report_error,
    stop_reason: report.stop_reason,
  });

const settle = (chat_id: string, delivered: PendingEvent[]) => {
  const rest = (pending.get(chat_id) ?? []).filter((event) => !delivered.includes(event));
  if (rest.length) {
    pending.set(chat_id, rest);
  } else {
    pending.delete(chat_id);
  }
  announce_change();
};

const hold_updates = (chat_id: string) => {
  const queue = pending.get(chat_id) ?? [];
  for (const event of queue) {
    if (event.update) {
      hold_update(event.update);
    }
  }
  settle(chat_id, queue.filter((event) => event.update));
};

const deliver = async (chat_id: string) => {
  settle(chat_id, (pending.get(chat_id) ?? []).filter((event) => event.task_id && result_was_read(event.task_id)));
  if (user_stopped(chat_id)) {
    hold_updates(chat_id);
  }
  const queue = pending.get(chat_id) ?? [];
  const first = queue[0];
  if (!first || delivering.has(chat_id) || held.has(chat_id)) {
    return;
  }
  const other = queue.findIndex((event) => event.origin !== first.origin);
  const batch = other < 0 ? queue : queue.slice(0, other);
  delivering.add(chat_id);
  let failed = false;
  try {
    const started = await start_internal_turn(chat_id, first.origin, batch.map((event) => event.text).join("\n\n"));
    if (started) {
      settle(chat_id, batch);
      hold_updates(chat_id);
    }
  } catch (error) {
    console.error(`[notify] continuation turn for chat ${chat_id} did not start, keeping ${queue.length} event(s) for the next delivery:`, error);
    queue.forEach((event) => undelivered.add(event));
    failed = true;
  } finally {
    delivering.delete(chat_id);
    announce_change();
  }
  if (failed && waiting_events(chat_id).length) {
    await deliver(chat_id);
  }
};

const queue_event = (chat_id: string, event: PendingEvent) => {
  pending.set(chat_id, [...(pending.get(chat_id) ?? []), event]);
  void deliver(chat_id);
};

export const notify_background_finished = (task: BackgroundTask, output: OutputView): void =>
  queue_event(task.chat_id, { origin: "background", text: background_event_text(task, output), task_id: task.id });

export const take_background_notes = (chat_id: string): TurnNote[] => {
  const background = (pending.get(chat_id) ?? []).filter((event) => event.origin === "background");
  settle(chat_id, background);
  return background
    .filter((event) => !event.task_id || !result_was_read(event.task_id))
    .map((event) => ({ kind: "notice", notice: "background_task", text: event.text, content: event.text }));
};

const notify_agent_finished = (report: AgentReport): void => {
  const superseded = (pending.get(report.chat_id) ?? []).filter((event) => report.status !== "completed" || event.update?.run_id !== report.run_id);
  pending.set(report.chat_id, superseded);
  queue_event(report.chat_id, { origin: "agent_report", text: agent_event_text(report) });
};

const notify_agent_update = (update: AgentUpdate): void =>
  queue_event(update.chat_id, {
    origin: "agent_update",
    text: update_event_text({ agent_id: update.agent_id, run_id: update.run_id, name: update.name, text: update.text }),
    update,
  });

export const notify_agent = (notice: AgentNotice): void => {
  switch (notice.kind) {
    case "report":
      notify_agent_finished(notice.report);
      return;
    case "update":
      notify_agent_update(notice.update);
      return;
    case "workflow":
      queue_event(notice.workflow.chat_id, { origin: "workflow", text: notice.workflow.text });
  }
};

export const deliver_pending_events = (chat_id: string): void => {
  void deliver(chat_id);
};

export const pending_event_count = (chat_id: string): number => waiting_events(chat_id).length + (delivering.has(chat_id) ? 1 : 0);

export const held_union = (entries: Iterable<[ClientId, string[]]>, connected: (client: ClientId) => boolean): Set<string> => {
  const union = new Set<string>();
  for (const [client, chat_ids] of entries) {
    if (connected(client)) {
      chat_ids.forEach((chat_id) => union.add(chat_id));
    }
  }
  return union;
};

const apply_holds = () => {
  const next = held_union(holds, client_connected);
  const released = [...held].filter((chat_id) => !next.has(chat_id));
  held = next;
  for (const chat_id of released) {
    void deliver(chat_id);
  }
};

export const chat_held = (chat_id: string): boolean => held.has(chat_id);

export const hold_events_for = (client: ClientId, chat_ids: string[]): void => {
  holds.set(client, chat_ids);
  apply_holds();
};

on_client_presence(apply_holds);

on_client_gone((client) => {
  holds.delete(client);
  apply_holds();
});

export const drop_pending_events = (chat_id: string): void => {
  pending.delete(chat_id);
  announce_change();
};
