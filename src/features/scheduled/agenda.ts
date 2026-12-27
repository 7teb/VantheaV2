import type { ScheduledTaskView } from "../../../shared/scheduled.ts";
import type { Translate } from "../../i18n/translate.ts";
import { clock_time, local_day, locale_of } from "./scheduled-time.ts";

export const by_next_run = (left: ScheduledTaskView, right: ScheduledTaskView): number =>
  Number(right.running) - Number(left.running) ||
  Number(right.enabled) - Number(left.enabled) ||
  Date.parse(left.next_run_at) - Date.parse(right.next_run_at) ||
  left.id.localeCompare(right.id);

const following_day = (time: number): number => {
  const date = new Date(time);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime();
};

export const agenda_day = (task: ScheduledTaskView, now: number, language: string, t: Translate): string => {
  if (task.running) {
    return t("scheduled.live");
  }
  if (!task.enabled) {
    return t("scheduled.paused");
  }
  const day = local_day(Date.parse(task.next_run_at));
  if (day <= local_day(now)) {
    return t("scheduled.today");
  }
  if (day === following_day(now)) {
    return t("scheduled.tomorrow");
  }
  return new Intl.DateTimeFormat(locale_of(language), { weekday: "long", day: "numeric", month: "long" }).format(day);
};

export const next_label = (iso: string, now: number, language: string): string => {
  const at = Date.parse(iso);
  return local_day(at) <= local_day(now) ? clock_time(iso, language) : new Intl.DateTimeFormat(locale_of(language), { weekday: "short" }).format(at);
};
