import assert from "node:assert/strict";
import { test } from "node:test";
import type { ScheduledTaskView } from "../shared/scheduled.ts";
import { agenda_day, by_next_run, next_label } from "../src/features/scheduled/agenda.ts";
import { clock_time } from "../src/features/scheduled/scheduled-time.ts";
import { translate, type Translate } from "../src/i18n/translate.ts";

const t: Translate = (key, vars) => translate("de", key, vars);
const now = new Date(2026, 11, 31, 23, 55).getTime();
const local = (day: number, hour: number, minute = 0) => new Date(2027, 0, day, hour, minute).toISOString();

const task = (id: string, next_run_at: string, flags: Partial<Pick<ScheduledTaskView, "running" | "enabled">> = {}): ScheduledTaskView => ({
  id,
  name: id,
  chat_id: id,
  project_path: "",
  prompt: "Run tests",
  interval: "24h",
  mode: "auto",
  choice: { model: "test", effort: "high", pro: false },
  enabled: true,
  running: false,
  created_at: local(0, 9),
  updated_at: local(0, 9),
  last_run: null,
  runs: [],
  next_run_at,
  ...flags,
});

test("agenda groups running, upcoming and paused tasks, with stable IDs for matching times", () => {
  const tasks = [
    task("paused", local(0, 10), { enabled: false }),
    task("later", local(2, 8)),
    task("b", local(1, 7)),
    task("running", local(3, 10), { running: true }),
    task("a", local(1, 7)),
    task("still-running", local(4, 10), { running: true, enabled: false }),
  ];
  assert.deepEqual(
    tasks.sort(by_next_run).map((item) => item.id),
    ["running", "still-running", "a", "b", "later", "paused"],
  );
});

test("the day heading rolls over at local midnight even across December and January", () => {
  const heading = (next: string) => agenda_day(task("a", next), now, "de", t);
  assert.equal(heading(local(0, 23, 59)), "Heute");
  assert.equal(heading(local(1, 0)), "Morgen");
  assert.equal(heading(local(1, 23, 59)), "Morgen");
  assert.equal(heading(local(2, 0)), "Samstag, 2. Januar");
});

test("running takes precedence over pause until the current run finishes", () => {
  const paused = task("a", local(1, 11), { enabled: false });
  assert.equal(agenda_day({ ...paused, running: true }, now, "de", t), "Läuft gerade");
  assert.equal(agenda_day(paused, now, "de", t), "Pausiert");
});

test("the sidebar shows a padded local clock today and a short weekday on later dates", () => {
  assert.equal(clock_time(local(1, 0), "de"), "00:00");
  assert.equal(clock_time(local(1, 9, 5), "de"), "09:05");
  assert.equal(next_label(local(0, 23, 58), now, "de"), "23:58");
  assert.equal(next_label(local(1, 0), now, "en"), "Fri");
});
