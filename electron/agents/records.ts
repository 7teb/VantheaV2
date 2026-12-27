import { coerce_hook_runs } from "../../shared/hook-notes.ts";
import type { Sequenced, StreamEventBody } from "../../shared/events.ts";
import type { AgentProfile, AgentRunStatus, AgentRunSummary, AgentSummary } from "../../shared/ipc/work.ts";
import { parse_claude_session } from "../chats/files.ts";
import type { ClaudeSessionRef } from "../claude/runtime.ts";
import { coerce_context_usage } from "../context/calibration.ts";
import { coerce_review } from "../permissions/review-coerce.ts";
import { as_array, as_iso, as_record, as_string, is_record, pick } from "../storage/coerce.ts";
import { parse_held, type HeldEntry } from "./inbox.ts";

export type RunRecord = AgentRunSummary & { parent_message_id: string; parent_call_id?: string };

export type AgentRecord = Omit<AgentSummary, "runs"> & {
  effort: string;
  project_root: string;
  created_at: string;
  updated_at: string;
  runs: RunRecord[];
  scope: string[];
  held: HeldEntry[];
  claude_session?: ClaudeSessionRef;
  interrupt_notice?: true;
};

export type StoredEvent = Sequenced & StreamEventBody;

export const max_stored_agents = 300;

const max_stored_runs = 50;

const statuses: readonly AgentRunStatus[] = ["running", "completed", "failed", "cancelled", "interrupted"];

const profiles: readonly AgentProfile[] = ["explore", "worker", "lead"];

const event_types: readonly StreamEventBody["type"][] = [
  "text",
  "reasoning",
  "reasoning_status",
  "reasoning_to_text",
  "reasoning_details",
  "retry",
  "response_cut",
  "tool_draft",
  "tool_call",
  "tool_start",
  "tool_progress",
  "tool_approval",
  "tool_decision",
  "tool_review",
  "tool_end",
  "steer",
  "notice",
  "compaction",
  "context",
  "usage",
  "end",
];

const safe_id = /^[A-Za-z0-9_-]{1,100}$/;

export const public_run = (run: RunRecord): AgentRunSummary => ({
  run_id: run.run_id,
  prompt: run.prompt,
  status: run.status,
  started_at: run.started_at,
  ended_at: run.ended_at,
  report: run.report,
  open_questions: run.open_questions,
});

export const public_summary = (record: AgentRecord): AgentSummary => ({
  agent_id: record.agent_id,
  chat_id: record.chat_id,
  name: record.name,
  description: record.description,
  topic: record.topic,
  model: record.model,
  effort: record.effort,
  profile: record.profile,
  without_tools: record.without_tools,
  runs: record.runs.map(public_run),
  ...(record.fast ? { fast: true as const } : {}),
  ...(record.workflow ? { workflow: record.workflow } : {}),
  ...(record.lead_id ? { lead_id: record.lead_id } : {}),
});

export const current_run = (record: AgentRecord): RunRecord | null => record.runs.at(-1) ?? null;

export const elapsed_seconds = (run: RunRecord): number => {
  const started = Date.parse(run.started_at);
  const ended = run.ended_at ? Date.parse(run.ended_at) : Date.now();
  return Number.isFinite(started) && Number.isFinite(ended) ? Math.max(0, Math.round((ended - started) / 1000)) : 0;
};

export const is_running = (record: AgentRecord): boolean => current_run(record)?.status === "running";

export const newest_first = (a: AgentRecord, b: AgentRecord) => b.updated_at.localeCompare(a.updated_at);

export const trim_runs = (runs: RunRecord[]): RunRecord[] => runs.slice(-max_stored_runs);

export const stored_index = (records: Iterable<AgentRecord>) => ({ version: 1, agents: [...records].sort(newest_first) });

const parse_run = (value: unknown, now: string): RunRecord | null => {
  const raw = as_record(value);
  const run_id = as_string(raw.run_id);
  if (!safe_id.test(run_id)) {
    return null;
  }
  const status = pick(raw.status, statuses, "interrupted");
  const ended_at = typeof raw.ended_at === "string" ? as_iso(raw.ended_at, now) : null;
  return {
    run_id,
    prompt: as_string(raw.prompt),
    status: status === "running" ? "interrupted" : status,
    started_at: as_iso(raw.started_at, now),
    ended_at: status === "running" ? now : ended_at,
    report: as_string(raw.report),
    open_questions: 0,
    parent_message_id: as_string(raw.parent_message_id),
    ...(typeof raw.parent_call_id === "string" ? { parent_call_id: raw.parent_call_id } : {}),
  };
};

const parse_workflow_link = (value: unknown): Pick<AgentRecord, "workflow"> => {
  const raw = as_record(value);
  return typeof raw.run_id === "string" && typeof raw.index === "number" ? { workflow: { run_id: raw.run_id, index: raw.index } } : {};
};

const parse_lead_link = (raw: Record<string, unknown>, agent_id: string, profile: AgentProfile): Pick<AgentRecord, "lead_id"> => {
  const lead_id = raw.lead_id;
  return typeof lead_id === "string" && safe_id.test(lead_id) && lead_id !== agent_id && profile !== "lead" ? { lead_id } : {};
};

const was_running = (raw: Record<string, unknown>): boolean => as_array(raw.runs).some((run) => as_record(run).status === "running");

const parse_agent = (value: unknown, now: string): AgentRecord | null => {
  const raw = as_record(value);
  const agent_id = as_string(raw.agent_id);
  const chat_id = as_string(raw.chat_id);
  if (!safe_id.test(agent_id) || !chat_id) {
    return null;
  }
  const runs = as_array(raw.runs)
    .map((entry) => parse_run(entry, now))
    .filter((run): run is RunRecord => run !== null);
  const claude_session = parse_claude_session(raw.claude_session);
  const profile = pick(raw.profile, profiles, "explore");
  return {
    agent_id,
    chat_id,
    name: as_string(raw.name, "Agent"),
    description: as_string(raw.description),
    topic: as_string(raw.topic),
    model: as_string(raw.model),
    effort: as_string(raw.effort),
    profile,
    without_tools: as_array(raw.without_tools).filter((entry): entry is string => typeof entry === "string"),
    project_root: as_string(raw.project_root),
    created_at: as_iso(raw.created_at, now),
    updated_at: as_iso(raw.updated_at, now),
    runs: trim_runs(runs),
    scope: as_array(raw.scope).filter((entry): entry is string => typeof entry === "string"),
    held: as_array(raw.held)
      .map(parse_held)
      .filter((entry): entry is HeldEntry => entry !== null),
    ...(raw.fast === true ? { fast: true as const } : {}),
    ...parse_workflow_link(raw.workflow),
    ...parse_lead_link(raw, agent_id, profile),
    ...(claude_session ? { claude_session } : {}),
    ...(runs.at(-1)?.status === "interrupted" && (raw.interrupt_notice === true || was_running(raw)) ? { interrupt_notice: true as const } : {}),
  };
};

export const parse_index = (value: unknown, now: string): { records: AgentRecord[]; interrupted: number } => {
  const entries = as_array(as_record(value).agents);
  const records = entries
    .map((entry) => parse_agent(entry, now))
    .filter((record): record is AgentRecord => record !== null)
    .sort(newest_first)
    .slice(0, max_stored_agents);
  const interrupted = entries.flatMap((entry) => as_array(as_record(entry).runs)).filter((run) => as_record(run).status === "running").length;
  return { records, interrupted };
};

const parse_review_event = (value: Record<string, unknown>, seq: number, at: number, chat_id: string): StoredEvent | null => {
  const call_id = as_string(value.call_id);
  const review = call_id ? coerce_review(value.review, chat_id, call_id) : null;
  return review ? { type: "tool_review", call_id, review, seq, at } : null;
};

export const parse_event = (value: unknown, chat_id: string): StoredEvent | null => {
  if (!is_record(value) || typeof value.seq !== "number" || typeof value.at !== "number") {
    return null;
  }
  if (value.type === "tool_review") {
    return parse_review_event(value, value.seq, value.at, chat_id);
  }
  if (value.type === "context") {
    const usage = coerce_context_usage(value.usage);
    return usage ? { type: "context", usage, seq: value.seq, at: value.at } : null;
  }
  if (value.type === "tool_end" && "hooks" in value) {
    const { hooks, ...rest } = value;
    const runs = coerce_hook_runs(hooks);
    return (runs.length ? { ...rest, hooks: runs } : rest) as StoredEvent;
  }
  return event_types.includes(value.type as StreamEventBody["type"]) ? (value as StoredEvent) : null;
};
