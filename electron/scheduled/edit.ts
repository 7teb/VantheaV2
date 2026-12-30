import { randomUUID } from "node:crypto";
import type { ChatMeta } from "../../shared/chat.ts";
import { same_choice } from "../../shared/models.ts";
import type { ScheduledInput, ScheduledTask } from "../../shared/scheduled.ts";
import { chat_meta, create_chat, delete_chat, update_meta } from "../chats/store.ts";
import { begin_removal, drop_task, end_removal, patch_task, put_task, scheduled_task, tasks_saved, view_of } from "./store.ts";
import { next_slot } from "./timing.ts";

export type TaskPatch = Partial<ScheduledInput>;

const changes = new Map<string, Promise<ScheduledTask>>();

const require_task = (id: string, expected?: ScheduledInput): ScheduledTask => {
  const task = scheduled_task(id);
  if (!task) {
    throw new Error(`scheduled task ${id} not found`);
  }
  if (expected) {
    const view = view_of(task);
    if (!view || view.name !== expected.name || view.project_path !== expected.project_path ||
        view.prompt !== expected.prompt || view.interval !== expected.interval || view.enabled !== expected.enabled ||
        view.mode !== expected.mode || !same_choice(view.choice, expected.choice)) {
      throw new Error("The scheduled task changed during review. List the tasks again before making another change.");
    }
  }
  return task;
};

export const create_task = async (input: ScheduledInput): Promise<ScheduledTask> => {
  const chat = await create_chat(input.project_path);
  await update_meta(chat.id, { title: input.name, choice: input.choice });
  const now = new Date().toISOString();
  const task: ScheduledTask = {
    id: randomUUID(),
    chat_id: chat.id,
    prompt: input.prompt,
    interval: input.interval,
    enabled: input.enabled,
    choice: input.choice,
    mode: input.mode,
    created_at: now,
    updated_at: now,
    next_run_at: now,
    last_run: null,
    runs: [],
  };
  put_task(task);
  try {
    await tasks_saved();
  } catch (error) {
    drop_task(task.id);
    await delete_chat(chat.id);
    throw error;
  }
  return task;
};

const next_run_at = (task: ScheduledTask, patch: TaskPatch, now: number): string => {
  const interval = patch.interval ?? task.interval;
  const switched_on = patch.enabled === true && !task.enabled;
  if (interval === task.interval && !switched_on) {
    return task.next_run_at;
  }
  return new Date(next_slot(Date.parse(task.last_run?.started_at ?? task.created_at), interval, now)).toISOString();
};

const undo_title = async (chat_id: string, before: ChatMeta, title?: string, project_path?: string): Promise<void> => {
  const current = chat_meta(chat_id);
  const restore_title = title !== undefined && current?.title === title ? before.title : undefined;
  const restore_path = project_path !== undefined && current?.project_path === project_path ? before.project_path : undefined;
  if (restore_title !== undefined || restore_path !== undefined) {
    await update_meta(chat_id, { title: restore_title, project_path: restore_path });
  }
};

const undo_change = (before: ScheduledTask, changed: ScheduledTask): void => {
  const restored = <Key extends keyof ScheduledTask>(current: ScheduledTask, key: Key): ScheduledTask[Key] => (current[key] === changed[key] ? before[key] : current[key]);
  patch_task(before.id, (current) => ({
    ...current,
    prompt: restored(current, "prompt"),
    interval: restored(current, "interval"),
    enabled: restored(current, "enabled"),
    choice: restored(current, "choice"),
    mode: restored(current, "mode"),
    updated_at: restored(current, "updated_at"),
    next_run_at: restored(current, "next_run_at"),
  }));
};

const apply_change = async (id: string, patch: TaskPatch, expected?: ScheduledInput): Promise<ScheduledTask> => {
  const task = require_task(id, expected);
  const meta = chat_meta(task.chat_id);
  const title = patch.name !== undefined && patch.name !== meta?.title ? patch.name : undefined;
  const project_path = patch.project_path !== undefined && patch.project_path !== meta?.project_path ? patch.project_path : undefined;
  if (title !== undefined || project_path !== undefined) {
    try {
      await update_meta(task.chat_id, { title, project_path });
      if (expected) {
        require_task(id, { ...expected, name: title ?? expected.name, project_path: project_path ?? expected.project_path });
      }
    } catch (error) {
      if (expected && meta) {
        await undo_title(task.chat_id, meta, title, project_path);
      }
      throw error;
    }
  }
  const now = Date.now();
  const before = scheduled_task(id);
  const next = before && patch_task(id, (current) => ({
    ...current,
    prompt: patch.prompt ?? current.prompt,
    interval: patch.interval ?? current.interval,
    enabled: patch.enabled ?? current.enabled,
    choice: patch.choice ?? current.choice,
    mode: patch.mode ?? current.mode,
    updated_at: new Date(now).toISOString(),
    next_run_at: next_run_at(current, patch, now),
  }));
  if (!before || !next) {
    throw new Error(`scheduled task ${id} was deleted while it was being changed`);
  }
  try {
    await tasks_saved();
  } catch (error) {
    undo_change(before, next);
    if (meta) {
      await undo_title(task.chat_id, meta, title, project_path);
    }
    throw error;
  }
  return next;
};

export const change_task = (id: string, patch: TaskPatch, expected?: ScheduledInput): Promise<ScheduledTask> => {
  const apply = () => apply_change(id, patch, expected);
  const change = changes.get(id)?.then(apply, apply) ?? apply();
  const forget = () => {
    if (changes.get(id) === change) {
      changes.delete(id);
    }
  };
  changes.set(id, change);
  change.then(forget, forget);
  return change;
};

export const set_task_enabled = (id: string, enabled: boolean): Promise<ScheduledTask> => change_task(id, { enabled });

const settle_delete = async (task: ScheduledTask): Promise<void> => {
  try {
    await tasks_saved();
    end_removal(task.id, false);
  } catch (error) {
    end_removal(task.id, chat_meta(task.chat_id) !== null);
    throw error;
  }
};

export const delete_task = (id: string, expected?: ScheduledInput): Promise<void> => {
  const task = require_task(id, expected);
  begin_removal(task);
  return settle_delete(task);
};
