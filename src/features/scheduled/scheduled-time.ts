import type { ScheduledTaskView } from "../../../shared/scheduled.ts";

const day_ms = 86_400_000;

export const locale_of = (language: string) => (language === "en" ? "en-GB" : language);

export const local_day = (time: number) => {
  const date = new Date(time);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
};

const formatted = (language: string, options: Intl.DateTimeFormatOptions, date: Date) =>
  new Intl.DateTimeFormat(locale_of(language), { ...options, hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(date)
    .map((part) => (part.type === "literal" ? part.value.replace(/,\s*/g, " ") : part.value))
    .join("");

export const clock_time = (iso: string, language: string): string => formatted(language, {}, new Date(iso));

export const clock_label = (iso: string, now: number, language: string): string => {
  const date = new Date(iso);
  const days = Math.round((local_day(date.getTime()) - local_day(now)) / day_ms);
  if (days === 0) {
    return formatted(language, {}, date);
  }
  if (Math.abs(days) <= 6) {
    return formatted(language, { weekday: "short" }, date);
  }
  return formatted(language, { day: "numeric", month: "short" }, date);
};

export const soonest_id = (tasks: readonly ScheduledTaskView[]): string | null => {
  let soonest: ScheduledTaskView | null = null;
  for (const task of tasks) {
    if (!task.enabled || task.running) {
      continue;
    }
    if (soonest === null || Date.parse(task.next_run_at) < Date.parse(soonest.next_run_at)) {
      soonest = task;
    }
  }
  return soonest?.id ?? null;
};
