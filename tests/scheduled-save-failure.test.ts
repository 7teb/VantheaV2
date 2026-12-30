import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { after, before, beforeEach, mock, test } from "node:test";
import type { ScheduledInput } from "../shared/scheduled.ts";
import { chat_meta, list_chats } from "../electron/chats/store.ts";
import { change_task, create_task, delete_task, set_task_enabled } from "../electron/scheduled/edit.ts";
import { load_scheduled, patch_task, scheduled_task, scheduled_tasks } from "../electron/scheduled/store.ts";
import { start_chats, start_settings, temp_root } from "./hooks-kit.ts";

let root = "";
let folder = "";
let count = 0;

const print = console.error;

const input: ScheduledInput = { name: "Heat", prompt: "Check the heat", interval: "1h", enabled: true, choice: { model: "a/b", effort: "high", pro: false }, mode: "auto", project_path: "" };

const write_file = fs.writeFile;

const block_disk = () =>
  mock.method(fs, "writeFile", async (...args: Parameters<typeof write_file>) => {
    if (String(args[0]).startsWith(folder)) {
      throw new Error("the disk is full");
    }
    return write_file(...args);
  });

const free_disk = () => mock.restoreAll();

before(async () => {
  root = await temp_root("scheduled-save");
  await start_settings(root);
  await start_chats(root);
});

beforeEach(async () => {
  free_disk();
  console.error = () => undefined;
  count += 1;
  folder = path.join(root, `tasks-${count}`);
  await fs.mkdir(folder);
  await load_scheduled(path.join(folder, "scheduled-tasks.json"));
});

after(async () => {
  console.error = print;
  await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

test("switching a task off, editing it or deleting it fails and changes nothing when it cannot be saved", async () => {
  const task = await create_task(input);
  block_disk();
  await assert.rejects(set_task_enabled(task.id, false), /scheduled-tasks\.json failed/);
  assert.equal(scheduled_task(task.id)?.enabled, true);
  await assert.rejects(change_task(task.id, { name: "Rain", prompt: "Check the rain", interval: "7d" }), /scheduled-tasks\.json failed/);
  assert.deepEqual(scheduled_task(task.id), task);
  assert.equal(chat_meta(task.chat_id)?.title, "Heat");
  await assert.rejects(async () => delete_task(task.id), /scheduled-tasks\.json failed/);
  assert.deepEqual(scheduled_task(task.id), task);
  free_disk();
  await set_task_enabled(task.id, false);
  await load_scheduled(path.join(folder, "scheduled-tasks.json"));
  assert.equal(scheduled_task(task.id)?.enabled, false);
  await delete_task(task.id);
  await load_scheduled(path.join(folder, "scheduled-tasks.json"));
  assert.deepEqual(scheduled_tasks(), []);
});

test("a failed edit keeps a run the scheduler recorded while it was saved", async () => {
  const task = await create_task(input);
  block_disk();
  const editing = set_task_enabled(task.id, false);
  const last_run = { message_id: "m1", started_at: "2026-11-04T10:00:00.000Z", ended_at: null, result: null, error: null };
  patch_task(task.id, (current) => ({ ...current, last_run }));
  await assert.rejects(editing);
  assert.deepEqual(scheduled_task(task.id), { ...task, last_run });
  free_disk();
});

test("a task that cannot be saved is not created and leaves no chat behind", async () => {
  const chats = list_chats().map((chat) => chat.id);
  block_disk();
  await assert.rejects(create_task(input), /scheduled-tasks\.json failed/);
  assert.deepEqual(scheduled_tasks(), []);
  assert.deepEqual(list_chats().map((chat) => chat.id), chats);
  free_disk();
});

const failed_saves = async (...saves: Promise<unknown>[]) => (await Promise.allSettled(saves)).map((save) => save.status);

test("two overlapping changes that both cannot be saved leave the task as it was", async () => {
  const task = await create_task(input);
  block_disk();
  assert.deepEqual(await failed_saves(set_task_enabled(task.id, false), set_task_enabled(task.id, true)), ["rejected", "rejected"]);
  assert.deepEqual(scheduled_task(task.id), task);
  assert.deepEqual(await failed_saves(change_task(task.id, { name: "X", prompt: "X" }), set_task_enabled(task.id, false), change_task(task.id, { name: "Y", prompt: "Y" })), ["rejected", "rejected", "rejected"]);
  assert.deepEqual(scheduled_task(task.id), task);
  assert.equal(chat_meta(task.chat_id)?.title, "Heat");
  free_disk();
});

test("a change that waited for a failed one is saved on the original values", async () => {
  const task = await create_task(input);
  block_disk();
  const first = change_task(task.id, { prompt: "X", interval: "7d" });
  const second = first.catch(() => free_disk()).then(() => undefined);
  const waiting = set_task_enabled(task.id, false);
  await assert.rejects(first, /scheduled-tasks\.json failed/);
  await second;
  const saved = await waiting;
  assert.deepEqual([saved.prompt, saved.interval, saved.enabled], ["Check the heat", "1h", false]);
  await load_scheduled(path.join(folder, "scheduled-tasks.json"));
  assert.deepEqual(scheduled_task(task.id), saved);
});

test("overlapping changes that can be saved all take effect, the later one last", async () => {
  const task = await create_task(input);
  await Promise.all([change_task(task.id, { prompt: "X", interval: "24h" }), change_task(task.id, { prompt: "Y" }), set_task_enabled(task.id, false)]);
  const saved = scheduled_task(task.id);
  assert.deepEqual([saved?.prompt, saved?.interval, saved?.enabled], ["Y", "24h", false]);
  await load_scheduled(path.join(folder, "scheduled-tasks.json"));
  assert.deepEqual(scheduled_task(task.id), saved);
});

test("a change and a delete that both cannot be saved leave the task as it was", async () => {
  const task = await create_task(input);
  block_disk();
  const saves = failed_saves(change_task(task.id, { prompt: "X" }), delete_task(task.id));
  assert.equal(scheduled_task(task.id), null);
  assert.deepEqual(scheduled_tasks(), []);
  assert.deepEqual(await saves, ["rejected", "rejected"]);
  assert.deepEqual(scheduled_task(task.id), task);
  free_disk();
});

test("a change made while a task is being deleted is refused and does not come back with it", async () => {
  const task = await create_task(input);
  block_disk();
  const deleting = delete_task(task.id);
  await assert.rejects(change_task(task.id, { prompt: "X" }), /not found/);
  await assert.rejects(async () => delete_task(task.id), /not found/);
  await assert.rejects(deleting, /scheduled-tasks\.json failed/);
  assert.deepEqual(scheduled_task(task.id), task);
  free_disk();
});
