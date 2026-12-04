import { report_file_notice, report_notice_context, report_notice_text, update_notice_text } from "../../shared/agent-notes.ts";
import type { AgentRunStatus } from "../../shared/ipc/work.ts";
import { peer_alert_intro } from "../../shared/peer-notes.ts";
import { has_steers, is_active, user_stopped } from "../turn/active.ts";
import type { TurnNote } from "../turn/session.ts";
import { workflow_note_content, type WorkflowReport } from "../workflows/notice.ts";
import { running_workflows_in_chat } from "../workflows/store.ts";
import { clear_interrupt_notices } from "./store.ts";
import { running_direct } from "./team.ts";
import { team_digest_note, team_report_note } from "./team-notes.ts";

export type AgentReport = {
  chat_id: string;
  agent_id: string;
  run_id: string;
  name: string;
  profile: string;
  model: string;
  status: AgentRunStatus;
  started_at: string;
  ended_at: string;
  report_path: string | null;
  report_error?: string;
  stop_reason: string;
  lead_id?: string;
};

export type AgentUpdate = { chat_id: string; agent_id: string; run_id: string; name: string; text: string; lead_id?: string };

export type AgentNotice =
  | { kind: "report"; report: AgentReport; held?: true }
  | { kind: "update"; update: AgentUpdate }
  | { kind: "workflow"; workflow: WorkflowReport };

export const major_wait_ms = 30 * 60 * 1000;

const pending = new Map<string, AgentNotice[]>();

const digests = new Map<string, string[]>();

const waiters = new Map<string, Set<() => void>>();

let continuation: ((notice: AgentNotice) => void) | null = null;

export const set_agent_continuation = (fn: (notice: AgentNotice) => void): void => {
  continuation = fn;
};

export const report_seconds = (report: AgentReport): number => {
  const started = Date.parse(report.started_at);
  const ended = Date.parse(report.ended_at);
  return Number.isFinite(started) && Number.isFinite(ended) ? Math.max(0, Math.round((ended - started) / 1000)) : 0;
};

export const wake_idle = (key: string): void => {
  const set = waiters.get(key);
  if (!set) {
    return;
  }
  waiters.delete(key);
  for (const wake of set) {
    wake();
  }
};

const notice_source = (notice: AgentNotice): { chat_id: string; run_id: string } => {
  switch (notice.kind) {
    case "report":
      return notice.report;
    case "update":
      return notice.update;
    case "workflow":
      return notice.workflow;
  }
};

const continue_with = (notice: AgentNotice) => {
  const { chat_id, run_id } = notice_source(notice);
  if (!continuation) {
    console.error(`[agents] ${notice.kind} of run ${run_id} in chat ${chat_id} has no continuation path and was dropped`);
    return;
  }
  try {
    continuation(notice);
  } catch (error) {
    console.error(`[agents] delivering the ${notice.kind} of run ${run_id} to chat ${chat_id} failed:`, error);
  }
};

const set_pending = (key: string, queue: AgentNotice[]) => {
  if (queue.length) {
    pending.set(key, queue);
  } else {
    pending.delete(key);
  }
};

const without_updates_of = (key: string, run_id: string): AgentNotice[] => (pending.get(key) ?? []).filter((note) => note.kind !== "update" || note.update.run_id !== run_id);

export const deliver_report = (report: AgentReport): void => {
  if (report.lead_id) {
    set_pending(report.lead_id, [...without_updates_of(report.lead_id, report.run_id), { kind: "report", report }]);
    wake_idle(report.lead_id);
    return;
  }
  const superseded = without_updates_of(report.chat_id, report.run_id);
  if (is_active(report.chat_id)) {
    set_pending(report.chat_id, [...superseded, { kind: "report", report }]);
  } else {
    set_pending(report.chat_id, superseded);
    continue_with({ kind: "report", report });
  }
  wake_idle(report.chat_id);
};

export const deliver_workflow = (workflow: WorkflowReport): void => {
  if (workflow.held || is_active(workflow.chat_id)) {
    set_pending(workflow.chat_id, [...(pending.get(workflow.chat_id) ?? []), { kind: "workflow", workflow }]);
  } else {
    continue_with({ kind: "workflow", workflow });
  }
  wake_idle(workflow.chat_id);
};

export const hold_report = (report: AgentReport): void => {
  set_pending(report.chat_id, [...(pending.get(report.chat_id) ?? []), { kind: "report", report, held: true }]);
};

export const queue_digest = (key: string, line: string): void => {
  digests.set(key, [...(digests.get(key) ?? []), line]);
};

export const hold_update = (update: AgentUpdate): void => {
  set_pending(update.chat_id, [...(pending.get(update.chat_id) ?? []), { kind: "update", update }]);
};

export const deliver_update = (update: AgentUpdate): void => {
  if (update.lead_id) {
    set_pending(update.lead_id, [...(pending.get(update.lead_id) ?? []), { kind: "update", update }]);
    wake_idle(update.lead_id);
    return;
  }
  if (!is_active(update.chat_id) && !user_stopped(update.chat_id)) {
    continue_with({ kind: "update", update });
    return;
  }
  hold_update(update);
  wake_idle(update.chat_id);
};

export const has_agent_notes = (chat_id: string): boolean => Boolean(pending.get(chat_id)?.length);

export const report_note_content = (text: string, agent_tools = true): string =>
  `[Internal app event, not a user message. One of your sub-agents finished. Its full report is saved in a file. Read the complete report before using its findings or writing your final answer. If it remains unread, identify it and explain why. Read it silently when no visible update is useful. This notification does not require an acknowledgment or a recap. You may defer reading while other useful work is in progress, but you must not silently skip the report. If other agents are still running and no visible update is useful, end the response with one short sentence that says what you are still waiting for.]\n\n${report_notice_context(text, agent_tools)}`;

export const update_note_content = (text: string): string =>
  `[Internal app event, not a user message. One of your sub-agents is still running and sent you this update. Use it to avoid duplicating its work or to adjust your plan; do not redo what it says it covers. Routine updates need no acknowledgment or fresh summary of the task; when nothing changes, end the response with one short sentence that says what you are waiting for. Speak at length only if a new result, changed action, blocker or user decision makes an update useful. Its final report notification still arrives when it finishes.]\n\n${text}`;

export const alert_note_content = (text: string): string => `${peer_alert_intro}\n\n${text}`;

export const digest_note_content = (text: string): string =>
  `[Internal app event, not a user message and not a task. A short line about messages between your sub-agents; get_agent_status shows the full texts. It needs no reply and no action unless it changes your plan.]\n\n${text}`;

const turn_note = (note: AgentNotice, agent_tools: boolean): TurnNote => {
  if (note.kind === "workflow") {
    return { kind: "notice", notice: "workflow_result", text: note.workflow.text, content: workflow_note_content(note.workflow.text) };
  }
  if (note.kind === "update") {
    const text = update_notice_text(note.update.name, note.update.agent_id, note.update.text);
    return { kind: "notice", notice: "agent_update", text, content: update_note_content(text) };
  }
  const { report } = note;
  const text = report_notice_text(report.name, report.agent_id, report.status, report_seconds(report), report_file_notice(report.agent_id, report.run_id, report.report_path, report.report_error, report.stop_reason, agent_tools));
  return { kind: "notice", notice: "agent_report", text, content: report_note_content(text, agent_tools) };
};

const digest_note = (text: string): TurnNote => ({ kind: "notice", notice: "peer_digest", text, content: digest_note_content(text) });

export const take_agent_notes = (chat_id: string, agent_tools = true): TurnNote[] => {
  const queue = pending.get(chat_id) ?? [];
  const lines = digests.get(chat_id) ?? [];
  pending.delete(chat_id);
  digests.delete(chat_id);
  clear_interrupt_notices(queue.flatMap((note) => (note.kind === "report" && note.held ? [note.report.agent_id] : [])));
  return [...queue.map((note) => turn_note(note, agent_tools)), ...lines.map(digest_note)];
};

const kept_note = (note: AgentNotice, stopped: boolean): boolean =>
  (stopped && note.kind === "update") || (note.kind === "workflow" && note.workflow.held) || (note.kind === "report" && note.held === true);

export const has_due_agent_notes = (chat_id: string): boolean => {
  const stopped = user_stopped(chat_id);
  return (pending.get(chat_id) ?? []).some((note) => !kept_note(note, stopped));
};

export const flush_reports = (chat_id: string): void => {
  const queue = pending.get(chat_id);
  if (!queue || is_active(chat_id)) {
    return;
  }
  const stopped = user_stopped(chat_id);
  const kept: AgentNotice[] = queue.filter((note) => kept_note(note, stopped));
  const due = queue.filter((note) => !kept.includes(note));
  set_pending(chat_id, kept);
  for (const [at, note] of due.entries()) {
    if (is_active(chat_id)) {
      set_pending(chat_id, [...(pending.get(chat_id) ?? []), ...due.slice(at)]);
      return;
    }
    continue_with(note);
  }
};

export const drop_agent_notes = (key: string): void => {
  pending.delete(key);
  digests.delete(key);
  wake_idle(key);
};

export const take_team_notes = (lead_id: string): TurnNote[] => {
  const queue = pending.get(lead_id) ?? [];
  const lines = digests.get(lead_id) ?? [];
  pending.delete(lead_id);
  digests.delete(lead_id);
  const notes = queue.flatMap((note): TurnNote[] => {
    if (note.kind === "report") {
      return [team_report_note(note.report, report_seconds(note.report))];
    }
    if (note.kind === "update") {
      const text = update_notice_text(note.update.name, note.update.agent_id, note.update.text);
      return [{ kind: "notice", notice: "agent_update", text, content: update_note_content(text) }];
    }
    return [];
  });
  return [...notes, ...lines.map(team_digest_note)];
};

export const has_team_notes = (lead_id: string): boolean => Boolean(pending.get(lead_id)?.length);

const next_wake = (key: string, ms: number | null, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const set = waiters.get(key) ?? new Set<() => void>();
    waiters.set(key, set);
    const done = () => {
      if (timer) {
        clearTimeout(timer);
      }
      signal.removeEventListener("abort", done);
      set.delete(done);
      if (!set.size && waiters.get(key) === set) {
        waiters.delete(key);
      }
      resolve();
    };
    const timer = ms === null ? null : setTimeout(done, ms);
    set.add(done);
    signal.addEventListener("abort", done, { once: true });
  });

export const wait_for_team = async (lead_id: string, waiting: () => boolean, signal: AbortSignal): Promise<void> => {
  while (waiting() && !signal.aborted) {
    await next_wake(lead_id, null, signal);
  }
};

const has_input = (chat_id: string) => has_agent_notes(chat_id) || has_steers(chat_id);

export const wait_for_input = async (chat_id: string, max_ms: number, signal: AbortSignal): Promise<boolean> => {
  const deadline = Date.now() + max_ms;
  while (!has_input(chat_id) && running_direct(chat_id) + running_workflows_in_chat(chat_id) > 0 && !signal.aborted) {
    const left = deadline - Date.now();
    if (left <= 0) {
      break;
    }
    await next_wake(chat_id, left, signal);
  }
  return has_input(chat_id);
};
