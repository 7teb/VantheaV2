import { apply_event, apply_events } from "../../shared/apply-event.ts";
import type { AgentEvent, TranscriptState } from "../../shared/events.ts";
import type { AgentApproval, AgentRun, AgentRunStatus } from "../../shared/ipc/work.ts";
import type { ContextUsage } from "../../shared/chat.ts";
import type { StoredContext } from "../context/calibration.ts";
import { pending_approvals } from "../permissions/approvals.ts";
import { error_text } from "../storage/coerce.ts";
import { create_interrupts, type Interrupts } from "../turn/interrupt.ts";
import type { Emitter } from "../turn/session.ts";
import type { InboxEntry } from "./inbox.ts";
import { append_journal, flush_journal, read_journal, read_journal_tail } from "./journal.ts";
import { current_run, parse_event, public_run, type AgentRecord, type RunRecord, type StoredEvent } from "./records.ts";
import { get_agent, run_file } from "./store.ts";
import { lead_of } from "./team.ts";

export type StopReason = "cancelled" | "app_closed";

export type LiveRun = {
  agent_id: string;
  run_id: string;
  chat_id: string;
  workflow_run_id: string | null;
  controller: AbortController;
  interrupts: Interrupts;
  transcript: TranscriptState;
  inbox: InboxEntry[];
  roster_seen: Map<string, string>;
  overlaps_seen: Set<string>;
  resendable: Set<string>;
  media_calls: Set<string>;
  kept_reports: string[];
  stop_reason: StopReason | null;
  finish_reason: string;
  removed: boolean;
  emit: Emitter;
  done: Promise<void>;
};

type EventListener = (event: AgentEvent) => void;

const app_closed_message = "The app was closed while this agent was running.";

const lives = new Map<string, LiveRun>();

const event_listeners = new Set<EventListener>();

const journal_entry = (event: StoredEvent, media_calls: Set<string>): (StoredEvent & { carried_media?: true }) | null => {
  if (event.type === "thinking_tokens") {
    return null;
  }
  if (event.type === "tool_end" && media_calls.has(event.call_id)) {
    return { ...event, carried_media: true };
  }
  if (event.type !== "tool_draft") {
    return event;
  }
  const { delta, path, old_text, ...entry } = event;
  return entry;
};

const fresh_transcript = (): TranscriptState => ({
  status: "streaming",
  steps: [],
  reasoning_details: [],
  retry: null,
  error: null,
  context: null,
  last_seq: 0,
  ended_at: null,
});

export const on_agent_event = (listener: EventListener): (() => void) => {
  event_listeners.add(listener);
  return () => event_listeners.delete(listener);
};

const publish = (event: AgentEvent) => {
  for (const listener of event_listeners) {
    try {
      listener(event);
    } catch (error) {
      console.error(`[agents] event listener for run ${event.run_id} failed: ${error_text(error)}`);
    }
  }
};

export const create_live = (agent_id: string, run_id: string, chat_id: string, workflow_run_id: string | null = null): LiveRun => {
  const file = run_file(agent_id, run_id);
  let seq = 0;
  const live: LiveRun = {
    agent_id,
    run_id,
    chat_id,
    workflow_run_id,
    controller: new AbortController(),
    interrupts: create_interrupts(),
    transcript: fresh_transcript(),
    inbox: [],
    roster_seen: new Map(),
    overlaps_seen: new Set(),
    resendable: new Set(),
    media_calls: new Set(),
    kept_reports: [],
    stop_reason: null,
    finish_reason: "",
    removed: false,
    done: Promise.resolve(),
    emit: (body) => {
      if (live.transcript.status !== "streaming") {
        return;
      }
      seq += 1;
      const event: StoredEvent = { ...body, seq, at: Date.now() };
      live.transcript = apply_event(live.transcript, event);
      if (live.removed) {
        return;
      }
      const entry = journal_entry(event, live.media_calls);
      if (entry) {
        append_journal(file, entry);
      }
      if (event.type === "tool_decision") {
        void flush_journal(file);
      }
      publish({ ...event, agent_id, run_id });
    },
  };
  lives.set(run_id, live);
  return live;
};

export const live_run = (run_id: string): LiveRun | null => lives.get(run_id) ?? null;

export const live_runs = (): LiveRun[] => [...lives.values()];

export const reachable_live = (agent: AgentRecord): LiveRun | null => {
  const run = current_run(agent);
  const live = run?.status === "running" ? live_run(run.run_id) : null;
  return live && !live.stop_reason && !live.removed && live.transcript.status === "streaming" ? live : null;
};

export const unreachable_state = (agent: AgentRecord): string => {
  const status = current_run(agent)?.status;
  return status === "running" ? "is ending its run" : `is not running (${status ?? "never started"})`;
};

export const forget_live = (run_id: string): void => {
  lives.delete(run_id);
};

export const agent_approval_key = (run_id: string) => `agent:${run_id}`;

export const waiting_approvals = (chat_id: string): AgentApproval[] => {
  const runs = new Map(
    live_runs()
      .filter((live) => live.chat_id === chat_id && !live.removed && live.transcript.status === "streaming")
      .map((live) => [agent_approval_key(live.run_id), live]),
  );
  return pending_approvals(chat_id).flatMap(({ key, call_id, request }) => {
    const live = runs.get(key);
    if (!live) {
      return [];
    }
    const agent = get_agent(live.agent_id);
    const lead = agent ? lead_of(agent) : null;
    return [{ agent_id: live.agent_id, run_id: live.run_id, call_id, name: agent?.name ?? "", ...(lead ? { lead_name: lead.name } : {}), request }];
  });
};

export const app_closed_end = { type: "end", status: "interrupted", error: { kind: "app_closed", message: app_closed_message } } as const;

export const last_text = (transcript: Pick<TranscriptState, "steps">): string => {
  for (let index = transcript.steps.length - 1; index >= 0; index -= 1) {
    const step = transcript.steps[index];
    if (step?.kind === "text" && step.text.trim()) {
      return step.text.trim();
    }
  }
  return "";
};

export const report_text = (transcript: TranscriptState): string => {
  const last = transcript.steps.findLast((step) => step.kind === "text" && step.text.trim());
  if (!last) {
    return "";
  }
  let first_round = last.round;
  while (first_round > 0 && transcript.steps.some((step) => step.kind === "notice" && step.notice === "output_limit" && step.round === first_round - 1)) {
    first_round -= 1;
  }
  return transcript.steps
    .filter((step) => step.kind === "text" && step.round >= first_round && step.round <= last.round)
    .map((step) => step.kind === "text" ? step.text : "")
    .join("")
    .trim();
};

const late_label = "Messages arrived after the report above. The agent's last message after reading them:";

export const keep_report = (live: LiveRun): void => {
  const { steps } = live.transcript;
  const at = steps.findLastIndex((step) => step.kind === "text" && step.text.trim());
  if (at < 0 || steps.slice(at + 1).some((step) => step.kind === "tool")) {
    return;
  }
  const text = report_text(live.transcript);
  if (text !== live.kept_reports.at(-1)) {
    live.kept_reports.push(text);
  }
};

export const final_report = (live: LiveRun): string => {
  const parts = [...live.kept_reports, report_text(live.transcript)];
  return parts.filter((part, index) => part && part !== parts[index - 1]).join(`\n\n${late_label}\n\n`);
};

export const final_status = (live: LiveRun): Exclude<AgentRunStatus, "running"> => {
  if (live.stop_reason === "cancelled") {
    return "cancelled";
  }
  if (live.stop_reason) {
    return "interrupted";
  }
  const status = live.transcript.status;
  if (status === "done") {
    return "completed";
  }
  if (status === "interrupted") {
    return "interrupted";
  }
  return status === "stopped" ? "cancelled" : "failed";
};

const settled = (transcript: TranscriptState, run: RunRecord): TranscriptState => {
  if (transcript.status !== "streaming" || run.status === "running") {
    return transcript;
  }
  const at = run.ended_at ? Date.parse(run.ended_at) : Date.now();
  return apply_event(transcript, { ...app_closed_end, seq: transcript.last_seq + 1, at: Number.isFinite(at) ? at : Date.now() });
};

const run_view = (agent: AgentRecord, run: RunRecord, transcript: TranscriptState): AgentRun => ({
  ...public_run(run),
  steps: transcript.steps,
  retry: transcript.retry,
  error: transcript.error,
  context: transcript.context,
  last_seq: transcript.last_seq,
  agent_id: agent.agent_id,
  name: agent.name,
});

export const read_agent_run = async (agent: AgentRecord, run: RunRecord): Promise<AgentRun> => {
  const live = lives.get(run.run_id);
  if (live) {
    const { status, ended_at } = live.transcript;
    return run_view(agent, status === "streaming" || run.status !== "running" ? run : { ...run, status: final_status(live), ended_at }, live.transcript);
  }
  const file = run_file(agent.agent_id, run.run_id);
  await flush_journal(file);
  const events = (await read_journal(file))
    .map((value) => parse_event(value, agent.chat_id))
    .filter((event): event is StoredEvent => event !== null)
    .sort((a, b) => a.seq - b.seq);
  return run_view(agent, run, settled(apply_events(fresh_transcript(), events), run));
};

const run_context = async (agent: AgentRecord, run: RunRecord): Promise<ContextUsage | null> => {
  const live = lives.get(run.run_id);
  if (live) {
    return live.transcript.context;
  }
  const file = run_file(agent.agent_id, run.run_id);
  await flush_journal(file);
  const [context, end] = (await read_journal_tail(file)).slice(-2).map((value) => parse_event(value, agent.chat_id));
  if (context?.type === "context" && end?.type === "end" && end.seq === context.seq + 1) {
    return context.usage;
  }
  return (await read_agent_run(agent, run)).context;
};

export const stored_agent_context = async (agent: AgentRecord): Promise<StoredContext> => {
  let floor: number | null = null;
  for (const run of agent.runs.toReversed()) {
    try {
      const context = await run_context(agent, run);
      if (!context) {
        continue;
      }
      floor ??= context.floor ?? 0;
      if (context.calibration) {
        return { calibration: context.calibration, floor };
      }
    } catch (error) {
      console.error(`[agents] reading the context of run ${run.run_id} of agent ${agent.agent_id} failed, it seeds no calibration:`, error);
    }
  }
  return { calibration: null, floor: floor ?? 0 };
};
