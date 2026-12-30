import { randomUUID } from "node:crypto";
import fsp from "node:fs/promises";
import path from "node:path";
import { match_agents } from "../../shared/agent-match.ts";
import type { AgentRunStatus, AgentSummary } from "../../shared/ipc/work.ts";
import { claude_runtime, type ClaudeSessionRef } from "../claude/runtime.ts";
import type { ApiMessage } from "../model/types.ts";
import { as_array, error_text, is_record } from "../storage/coerce.ts";
import { keep_corrupt, read_json, write_json, write_json_sync } from "../storage/json-file.ts";
import { path_key } from "../storage/paths.ts";
import { get_run } from "../workflows/store.ts";
import type { HeldEntry } from "./inbox.ts";
import { drop_journal } from "./journal.ts";
import { mark_task_prompts } from "./legacy-context.ts";
import {
  current_run,
  is_running,
  max_stored_agents,
  newest_first,
  parse_index,
  public_summary,
  stored_index,
  trim_runs,
  type AgentRecord,
  type RunRecord,
} from "./records.ts";

export type NewAgent = Pick<AgentRecord, "chat_id" | "name" | "description" | "topic" | "scope" | "model" | "effort" | "profile" | "without_tools" | "project_root" | "workflow" | "lead_id">;

export type AgentLookup = { agent: AgentRecord } | { agent: null; error: string };

type Listener = (summary: AgentSummary) => void;

const agents = new Map<string, AgentRecord>();

const starting = new Set<AgentRecord>();

const listeners = new Set<Listener>();

let root: string | null = null;

let loaded = false;

const agents_root = (): string => {
  if (!root) {
    throw new Error("agent store used before init_agent_store");
  }
  return root;
};

const index_file = () => path.join(agents_root(), "index.json");

const agent_dir = (agent_id: string) => path.join(agents_root(), agent_id);

const context_file = (agent_id: string) => path.join(agent_dir(agent_id), "context.json");

export const context_log_file = (agent_id: string) => path.join(agent_dir(agent_id), "context.jsonl");

export const run_file = (agent_id: string, run_id: string) => path.join(agent_dir(agent_id), `${run_id}.jsonl`);

const now_iso = () => new Date().toISOString();

const save_index = () => {
  const file = index_file();
  write_json(file, stored_index(agents.values())).catch((error: unknown) => {
    console.error(`[agents] saving ${file} failed: ${error_text(error)}`);
  });
};

const changed = (record: AgentRecord) => {
  const summary = public_summary(record);
  for (const listener of listeners) {
    try {
      listener(summary);
    } catch (error) {
      console.error(`[agents] change listener for agent ${record.agent_id} failed: ${error_text(error)}`);
    }
  }
};

export const init_agent_store = async (dir: string): Promise<void> => {
  root = dir;
  loaded = false;
  agents.clear();
  starting.clear();
  const file = index_file();
  const stored = await read_json(file);
  if (stored.status === "corrupt") {
    console.error(`[agents] ${file} is not valid JSON (${stored.error}), keeping a copy at ${await keep_corrupt(file)}`);
    loaded = true;
    return;
  }
  loaded = true;
  if (stored.status === "missing") {
    return;
  }
  const parsed = parse_index(stored.value, now_iso());
  for (const record of parsed.records) {
    agents.set(record.agent_id, record);
  }
  if (parsed.interrupted) {
    save_index();
  }
};

export const save_index_sync = (): void => {
  if (!loaded) {
    return;
  }
  const file = index_file();
  try {
    write_json_sync(file, stored_index(agents.values()));
  } catch (error) {
    console.error(`[agents] saving ${file} on quit failed: ${error_text(error)}`);
  }
};

export const on_agents_changed = (listener: Listener): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const get_agent = (agent_id: string): AgentRecord | null => agents.get(agent_id) ?? null;

export const retain_agent = (record: AgentRecord): (() => void) => {
  if (agents.get(record.agent_id) !== record) throw new Error(`Agent ${record.agent_id} is no longer available.`);
  if (starting.has(record)) throw new Error(`Agent ${record.agent_id} is already starting.`);
  starting.add(record);
  return () => {
    starting.delete(record);
  };
};

export const chat_agents = (chat_id: string): AgentRecord[] => [...agents.values()].filter((record) => record.chat_id === chat_id).sort(newest_first);

export const list_agents = (chat_id: string): AgentSummary[] => chat_agents(chat_id).map(public_summary);

export const running_in_chat = (chat_id: string): number => chat_agents(chat_id).filter(is_running).length;

export const find_agent = (id: string, chat_id: string): AgentLookup => {
  const matches = match_agents(chat_agents(chat_id), id);
  const [only] = matches;
  if (only && matches.length === 1) {
    return { agent: only };
  }
  if (matches.length > 1) {
    return { agent: null, error: `${id} matches ${matches.length} agents (${matches.slice(0, 5).map((record) => record.agent_id).join(", ")}); pass more of the id.` };
  }
  return { agent: null, error: `No agent ${id} exists in this chat. Agents are addressed by their id, not by their name: use the id list_agents shows, or its short form Name#xxxxxxxx.` };
};

const drop_claude_session = (record: AgentRecord) => {
  const ref = record.claude_session;
  if (!ref) {
    return;
  }
  claude_runtime()
    .delete_session(ref.session_id, ref.cwd)
    .catch((error: unknown) => console.error(`[agents] deleting Claude Code session ${ref.session_id} of agent ${record.agent_id} failed: ${error_text(error)}`));
};

export const remove_agents = async (agent_ids: string[]): Promise<void> => {
  for (const agent_id of agent_ids) {
    const record = agents.get(agent_id);
    if (!record) {
      continue;
    }
    agents.delete(agent_id);
    drop_claude_session(record);
    for (const run of record.runs) {
      drop_journal(run_file(agent_id, run.run_id));
    }
  }
  save_index();
  await Promise.all(
    agent_ids.map((agent_id) =>
      fsp.rm(agent_dir(agent_id), { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }).catch((error: unknown) => {
        console.error(`[agents] deleting ${agent_dir(agent_id)} failed: ${error_text(error)}`);
      }),
    ),
  );
};

const prune = () => {
  const in_running_workflow = (record: AgentRecord) => record.workflow !== undefined && get_run(record.workflow.run_id)?.summary.status === "running";
  const leading = new Set([...agents.values()].flatMap((record) => (record.lead_id && is_running(record) ? [record.lead_id] : [])));
  const idle = [...agents.values()]
    .filter((record) => record.runs.length > 0 && !starting.has(record) && !is_running(record) && !in_running_workflow(record) && !leading.has(record.agent_id))
    .sort(newest_first);
  const excess = agents.size - max_stored_agents;
  if (excess > 0) {
    void remove_agents(idle.slice(-excess).map((record) => record.agent_id));
  }
};

export const create_agent = (fields: NewAgent): AgentRecord => {
  const now = now_iso();
  const record: AgentRecord = { ...fields, agent_id: `agent_${randomUUID()}`, created_at: now, updated_at: now, runs: [], held: [] };
  agents.set(record.agent_id, record);
  prune();
  return record;
};

export const move_project_agents = (old_path: string, next_path: string): void => {
  const key = path_key(old_path);
  const moved = [...agents.values()].filter((record) => path_key(record.project_root) === key);
  if (!moved.length) {
    return;
  }
  for (const record of moved) {
    record.project_root = next_path;
  }
  save_index();
};

export const flag_interrupt_notice = (agent_id: string): void => {
  const record = agents.get(agent_id);
  if (record) {
    record.interrupt_notice = true;
  }
};

export const interrupt_notices = (): AgentRecord[] => [...agents.values()].filter((record) => record.interrupt_notice);

const drop_interrupt_flags = (agent_ids: string[]): boolean => {
  const flagged = interrupt_notices().filter((record) => agent_ids.includes(record.agent_id) || (record.lead_id !== undefined && agent_ids.includes(record.lead_id)));
  for (const record of flagged) {
    delete record.interrupt_notice;
  }
  return flagged.length > 0;
};

export const clear_interrupt_notices = (agent_ids: string[]): void => {
  if (drop_interrupt_flags(agent_ids)) {
    save_index();
  }
};

export const begin_run = (record: AgentRecord, prompt: string, parent_message_id: string, parent_call_id?: string): RunRecord => {
  const now = now_iso();
  const run: RunRecord = {
    run_id: `run_${randomUUID()}`,
    prompt,
    status: "running",
    started_at: now,
    ended_at: null,
    report: "",
    open_questions: 0,
    parent_message_id,
    ...(parent_call_id ? { parent_call_id } : {}),
  };
  record.runs = trim_runs([...record.runs, run]);
  record.updated_at = now;
  drop_interrupt_flags([record.agent_id]);
  save_index();
  changed(record);
  return run;
};

export const end_run = (agent_id: string, run_id: string, status: Exclude<AgentRunStatus, "running">, report: string): RunRecord | null => {
  const record = agents.get(agent_id);
  const run = record?.runs.find((entry) => entry.run_id === run_id);
  if (!record || !run || run.status !== "running") {
    return run ?? null;
  }
  run.status = status;
  run.ended_at = now_iso();
  run.report = report;
  record.updated_at = run.ended_at;
  save_index();
  changed(record);
  return run;
};

export const set_open_questions = (agent_id: string, count: number): void => {
  const record = agents.get(agent_id);
  const run = record ? current_run(record) : null;
  if (!record || !run || run.open_questions === count) {
    return;
  }
  run.open_questions = count;
  changed(record);
};

export const hold_message = (agent_id: string, entry: HeldEntry): void => {
  const record = agents.get(agent_id);
  if (!record) {
    return;
  }
  record.held = [...record.held, entry];
  save_index();
};

export const set_agent_claude_session = (agent_id: string, ref: ClaudeSessionRef | null): void => {
  const record = agents.get(agent_id);
  if (!record) {
    if (ref) {
      throw new Error(`agent ${agent_id} no longer exists, so Claude Code session ${ref.session_id} is not stored with it`);
    }
    return;
  }
  if (ref) {
    record.claude_session = ref;
  } else {
    delete record.claude_session;
  }
  save_index();
};

export const take_held = (agent_id: string): HeldEntry[] => {
  const record = agents.get(agent_id);
  if (!record?.held.length) {
    return [];
  }
  const held = record.held;
  record.held = [];
  save_index();
  return held;
};

const valid_message = (entry: unknown): entry is ApiMessage => {
  if (!is_record(entry)) {
    return false;
  }
  if (entry.role === "user") {
    return typeof entry.content === "string" || Array.isArray(entry.content);
  }
  if (entry.role === "assistant") {
    return (typeof entry.content === "string" || entry.content === null) && (entry.tool_calls === undefined || Array.isArray(entry.tool_calls));
  }
  return entry.role === "tool" && typeof entry.tool_call_id === "string" && typeof entry.content === "string";
};

export const parse_context = (value: unknown): ApiMessage[] => as_array(value).filter(valid_message);

export const save_context = async (agent_id: string, messages: ApiMessage[]): Promise<boolean> => {
  const file = context_file(agent_id);
  try {
    await write_json(file, messages);
    return true;
  } catch (error) {
    console.error(`[agents] saving the context of agent ${agent_id} to ${file} failed: ${error_text(error)}`);
    return false;
  }
};

export const load_context = async (agent: AgentRecord): Promise<ApiMessage[]> => {
  const file = context_file(agent.agent_id);
  const stored = await read_json(file);
  if (stored.status === "missing") {
    return [];
  }
  if (stored.status === "corrupt") {
    throw new Error(`the saved context of agent ${agent.agent_id} (${file}) is not valid JSON: ${stored.error}`);
  }
  return mark_task_prompts(parse_context(stored.value), agent.runs.map((run) => run.prompt));
};
