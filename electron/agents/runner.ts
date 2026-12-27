import type { PermissionMode } from "../../shared/chat.ts";
import type { AgentProfile, AgentRunSummary, AgentSummary } from "../../shared/ipc/work.ts";
import { listed_model, model_listing, with_choice, type ModelEntry, type ModelListing, type PlanServing } from "../../shared/models.ts";
import type { Settings } from "../../shared/settings.ts";
import { no_stored_context, type StoredContext } from "../context/calibration.ts";
import { max_running_agents, user_config_file } from "../settings/user-config.ts";
import { until_aborted } from "../model/transport.ts";
import type { ApiMessage } from "../model/types.ts";
import type { ReviewModelCall, SideModelCall, Tool, ToolProfile } from "../tools/types.ts";
import { without_media } from "../turn/carriers.ts";
import type { ClaudeTurnInput } from "../turn/claude/drive.ts";
import type { ReasoningStatusCall, StreamFn, TurnSession } from "../turn/session.ts";
import { flush_journals_sync } from "./journal.ts";
import { add_direct_authorization } from "../permissions/context.ts";
import { app_closed_end, create_live, final_report, last_text, live_run, live_runs, reachable_live, stored_agent_context, type LiveRun, type StopReason } from "./live.ts";
import { deliver_to, on_peer_ended, return_undelivered } from "./peers.ts";
import type { Fork } from "./fork.ts";
import { forget_chat_questions, sync_open_questions } from "./questions.ts";
import { current_run, is_running, public_run, public_summary, type AgentRecord } from "./records.ts";
import { deliver_report, drop_agent_notes, hold_report, wake_idle } from "./reports.ts";
import { label_of, profile_text } from "./roster.ts";
import { drive, lead_report, with_open_questions } from "./run-drive.ts";
import { parent_tools } from "./session.ts";
import { lead_of, parent_key, running_members, team_members } from "./team.ts";
import type { WorkflowAgentLink } from "./workflow-agent.ts";
import {
  begin_run,
  chat_agents,
  clear_interrupt_notices,
  create_agent,
  end_run,
  flag_interrupt_notice,
  get_agent, retain_agent,
  init_agent_store,
  interrupt_notices,
  load_context,
  remove_agents,
  running_in_chat,
  save_index_sync,
} from "./store.ts";

export type AgentDeps = {
  dir: string;
  stream: StreamFn;
  resolve_tools: (profile: ToolProfile, settings: Settings, model: ModelEntry) => Tool[];
  side_model: SideModelCall;
  review_call: ReviewModelCall;
  models: () => Promise<ModelEntry[]>;
  plan?: () => Promise<PlanServing>;
  reasoning_status?: ReasoningStatusCall;
  claude_turn?: (session: TurnSession, input: ClaudeTurnInput) => Promise<void>;
};

export type RunContext = {
  chat_id: string;
  parent_message_id: string;
  parent_call_id: string;
  project_root: string;
  user_request: string;
  mode: PermissionMode;
  settings: Settings;
  prompt: string;
  workflow?: WorkflowAgentLink;
  fork?: Fork;
};

export type DeployRequest = RunContext & Pick<AgentRecord, "name" | "description" | "topic" | "scope" | "profile" | "without_tools" | "effort" | "lead_id" | "fast"> & { model: ModelEntry; model_id?: string };

export type StartedRun = { agent: AgentSummary; run: AgentRunSummary };

let deps: AgentDeps | null = null;

const current_deps = (): AgentDeps => {
  if (!deps) {
    throw new Error("agents used before init_agents");
  }
  return deps;
};

const interrupt_reason = (lead: AgentRecord, flagged: AgentRecord[]): string => {
  const team = team_members(lead);
  const interrupted = team.filter((member) => flagged.includes(member));
  const labels = interrupted.length ? `: ${interrupted.map(label_of).join(", ")}` : "";
  return `error app_closed: The app was closed while this lead and its team were running. ${interrupted.length} of its ${team.length} members were interrupted with it${labels}. get_agent_status with the lead's agent_id lists the team; continue_agent on the lead continues it with its team knowledge, and it can continue its members.`;
};

const hold_interrupt_notices = () => {
  const flagged = interrupt_notices();
  const covered = new Set<AgentRecord>();
  for (const lead of flagged) {
    const run = current_run(lead);
    if (lead.profile !== "lead" || !run) {
      continue;
    }
    for (const record of [lead, ...team_members(lead)]) {
      covered.add(record);
    }
    hold_report({
      chat_id: lead.chat_id,
      agent_id: lead.agent_id,
      run_id: run.run_id,
      name: lead.name,
      profile: profile_text(lead),
      model: lead.model,
      status: "interrupted",
      started_at: run.started_at,
      ended_at: run.ended_at ?? run.started_at,
      report_path: null,
      stop_reason: interrupt_reason(lead, flagged),
    });
  }
  clear_interrupt_notices(flagged.filter((record) => !covered.has(record)).map((record) => record.agent_id));
};

export const init_agents = async (options: AgentDeps): Promise<void> => {
  deps = options;
  await init_agent_store(options.dir);
  hold_interrupt_notices();
};

const agent_listing = async (id: string): Promise<ModelListing> => {
  const models = await current_deps().models();
  const listed = model_listing(models, id);
  if (!listed) {
    throw new Error(`Unknown model ${id}. Available models: ${models.map((model) => model.id).join(", ")}`);
  }
  return listed.tier === "flex" ? listed : { entry: listed.entry, pro: listed.pro };
};

export const find_agent_model = async (id: string): Promise<ModelEntry> => listed_model(await agent_listing(id));

export const agent_model_id = async (id: string): Promise<string> => {
  const listed = await agent_listing(id);
  return listed.tier === "flex" ? id : listed_model(listed).id;
};

export const find_fast_model = async (id: string): Promise<ModelEntry | null> => {
  const listed = await agent_listing(id);
  if (!listed.entry.id.startsWith("openai/") || listed.tier) {
    return null;
  }
  const plan = await current_deps().plan?.();
  const fast = with_choice(listed.entry, { pro: listed.pro, tier: "fast" }, plan);
  return fast.label === listed_model(listed, plan).label ? null : fast;
};

export const validate_without_tools = (profile: AgentProfile, names: string[], settings: Settings, model: ModelEntry, member = false): string[] => {
  const offered = parent_tools(current_deps().resolve_tools(profile, settings, model), member).map((tool) => tool.spec.name);
  const unknown = names.filter((name) => !offered.includes(name));
  if (unknown.length) {
    throw new Error(`without_tools can only remove tools of the ${profile} profile; ${unknown.join(", ")} ${unknown.length === 1 ? "is" : "are"} not among them. Tools of the ${profile} profile: ${offered.join(", ")}.`);
  }
  return [...new Set(names)];
};

export const running_agent_roots = (): string[] =>
  live_runs().flatMap((live) => {
    const agent = get_agent(live.agent_id);
    return agent && is_running(agent) ? [agent.project_root] : [];
  });

const in_workflow_run = (agent: AgentRecord): boolean => {
  const run = current_run(agent);
  return run?.status === "running" && Boolean(live_run(run.run_id)?.workflow_run_id);
};

export const ensure_capacity = (chat_id: string, count = 1): void => {
  const limit = max_running_agents();
  const running = running_in_chat(chat_id) - chat_agents(chat_id).filter(in_workflow_run).length;
  if (count > 1 && running + count > limit) {
    throw new Error(`At most ${limit} agents can run at once in this chat and ${running} are running, so these ${count} do not fit and none was started. Start fewer, wait for some to finish or cancel some. The limit is max_running_agents in ${user_config_file()}.`);
  }
  if (running >= limit) {
    throw new Error(`At most ${limit} agents can run at once in this chat; wait for one to finish or cancel one. The limit is max_running_agents in ${user_config_file()}.`);
  }
};

const stop_live = (live: LiveRun, reason: StopReason) => {
  if (live.stop_reason) {
    return;
  }
  live.stop_reason = reason;
  live.controller.abort(new Error(`agent run ${live.run_id} stopped: ${reason}`));
};

const launch = (agent: AgentRecord, request: RunContext, model: ModelEntry, context: ApiMessage[], stored: StoredContext): StartedRun => {
  const run = begin_run(agent, request.prompt, request.parent_message_id, request.parent_call_id);
  sync_open_questions(agent.agent_id);
  const live = create_live(agent.agent_id, run.run_id, agent.chat_id, request.workflow?.run_id ?? null);
  live.done = drive(current_deps, agent, run, live, request, model, context, stored);
  return { agent: public_summary(agent), run: public_run(run) };
};

const ensure_lead_live = (lead: AgentRecord | null) => {
  if (lead && !reachable_live(lead)) {
    throw new Error(`Lead ${label_of(lead)} is not running, so it cannot start a run of a team member.`);
  }
};

const ensure_lead = (request: DeployRequest) => {
  if (!request.lead_id) {
    return;
  }
  const lead = get_agent(request.lead_id);
  if (!lead || lead.chat_id !== request.chat_id || lead.profile !== "lead") {
    throw new Error(`Agent ${request.lead_id} is not a lead of this chat, so it cannot have team members.`);
  }
  if (request.profile === "lead") {
    throw new Error("A lead cannot deploy another lead.");
  }
  ensure_lead_live(lead);
};

export const deploy_agent = (request: DeployRequest): StartedRun => {
  ensure_lead(request);
  if (!request.workflow) {
    ensure_capacity(request.chat_id);
  }
  const agent = create_agent({
    chat_id: request.chat_id,
    name: request.name,
    description: request.description,
    topic: request.topic,
    scope: request.scope,
    model: request.model_id ?? request.model.id,
    effort: request.effort,
    profile: request.profile,
    without_tools: request.without_tools,
    project_root: request.project_root,
    ...(request.workflow ? { workflow: { run_id: request.workflow.run_id, index: request.workflow.index } } : {}),
    ...(request.lead_id ? { lead_id: request.lead_id } : {}),
    ...(request.fast ? { fast: true as const } : {}),
  });
  return launch(agent, request, request.model, [], no_stored_context);
};

const ensure_idle = (agent: AgentRecord) => {
  if (get_agent(agent.agent_id) !== agent) throw new Error(`Agent ${agent.agent_id} is no longer available.`);
  if (current_run(agent)?.status === "running") {
    throw new Error(`Agent ${agent.agent_id} is still running; steer it with message_agent or wait for its report.`);
  }
};

export const ensure_continuable = (agent: AgentRecord, project_root: string): void => {
  if (agent.project_root !== project_root) {
    throw new Error(`Agent ${agent.agent_id} belongs to the project ${agent.project_root}, not the open one.`);
  }
  ensure_idle(agent);
};

export const continue_agent = async (agent: AgentRecord, request: RunContext, signal?: AbortSignal): Promise<StartedRun> => {
  ensure_continuable(agent, request.project_root);
  const release = retain_agent(agent);
  try {
    const model = (agent.fast ? await find_fast_model(agent.model) : null) ?? (await find_agent_model(agent.model));
    const previous = current_run(agent);
    const pending = previous && live_run(previous.run_id);
    if (pending) {
      await (signal ? until_aborted(() => pending.done, signal) : pending.done);
      if (pending.removed) throw new Error(`Agent ${agent.agent_id} is no longer available.`);
    }
    const saved = await load_context(agent);
    const seen = model.vision ? saved : without_media(saved, "image_url");
    const context = model.audio ? seen : without_media(seen, "input_audio");
    const stored = await stored_agent_context(agent);
    ensure_continuable(agent, request.project_root);
    ensure_capacity(agent.chat_id);
    ensure_lead_live(lead_of(agent));
    signal?.throwIfAborted();
    return launch(agent, request, model, context, stored);
  } finally {
    release();
  }
};

const stop_run = (agent: AgentRecord): boolean => {
  const run = current_run(agent);
  if (run?.status !== "running") {
    return false;
  }
  const live = live_run(run.run_id);
  if (live) {
    stop_live(live, "cancelled");
  }
  end_run(agent.agent_id, run.run_id, "cancelled", live ? last_text(live.transcript) : "");
  on_peer_ended(agent);
  wake_idle(parent_key(agent));
  wake_idle(agent.chat_id);
  return true;
};

const tell_lead = (agent: AgentRecord, lead: AgentRecord) => {
  const run = current_run(agent);
  if (!run || !reachable_live(lead)) {
    return;
  }
  deliver_report({
    chat_id: agent.chat_id,
    agent_id: agent.agent_id,
    run_id: run.run_id,
    name: agent.name,
    profile: profile_text(agent),
    model: agent.model,
    status: "cancelled",
    started_at: run.started_at,
    ended_at: run.ended_at ?? new Date().toISOString(),
    report_path: null,
    stop_reason: "stopped from outside your team, by the user or the main agent; no report was written",
    lead_id: lead.agent_id,
  });
};

export const cancel_agent = (agent: AgentRecord, origin: "parent" | "outside" = "outside"): boolean => {
  if (agent.profile === "lead") {
    const members = running_members(agent);
    const lead_stopped = stop_run(agent);
    const stopped = members.map(stop_run);
    return lead_stopped || stopped.some(Boolean);
  }
  if (!stop_run(agent)) {
    return false;
  }
  const lead = lead_of(agent);
  if (lead && origin === "outside") {
    tell_lead(agent, lead);
  }
  return true;
};

export const message_agent = (agent: AgentRecord, text: string, interrupt = false): boolean => {
  const live = reachable_live(agent);
  if (!live) {
    return false;
  }
  deliver_to(live, { from: "main", text });
  if (interrupt) {
    live.interrupts.request();
  }
  return true;
};

export const message_agent_as_user = (agent: AgentRecord, run_id: string, text: string, steer_id: string): boolean => {
  const live = reachable_live(agent);
  if (live?.run_id !== run_id) {
    return false;
  }
  const at = Date.now();
  add_direct_authorization(agent.chat_id, steer_id, `"${agent.name}" (${agent.agent_id})`, text, at);
  deliver_to(live, { from: "user", steer_id, at, text });
  return true;
};

export const clear_chat_agents = async (chat_id: string): Promise<void> => {
  drop_agent_notes(chat_id);
  for (const agent of chat_agents(chat_id)) {
    if (agent.profile === "lead") {
      drop_agent_notes(agent.agent_id);
    }
  }
  forget_chat_questions(chat_id);
  const owned = chat_agents(chat_id).map((agent) => agent.agent_id);
  const settling: Promise<void>[] = [];
  for (const live of live_runs()) {
    if (live.chat_id !== chat_id) {
      continue;
    }
    live.removed = true;
    stop_live(live, "cancelled");
    settling.push(live.done);
  }
  await Promise.all(settling);
  await remove_agents(owned);
};

const is_lead_run = (live: LiveRun) => get_agent(live.agent_id)?.profile === "lead";

export const shutdown_agents_sync = (): void => {
  const reports = new Map(live_runs().map((live) => [live.run_id, with_open_questions({ agent_id: live.agent_id, name: get_agent(live.agent_id)?.name ?? "Agent" }, final_report(live))]));
  for (const live of live_runs()) {
    return_undelivered(live, true);
  }
  const ordered = [...live_runs().filter((live) => !is_lead_run(live)), ...live_runs().filter(is_lead_run)];
  for (const live of ordered) {
    const agent = get_agent(live.agent_id);
    const run = agent && current_run(agent);
    if (!run || run.run_id !== live.run_id || run.status !== "running") {
      if (live.stop_reason === "cancelled") {
        live.emit({ type: "end", status: "stopped", error: null });
      }
      continue;
    }
    const report = reports.get(live.run_id) ?? "";
    flag_interrupt_notice(live.agent_id);
    live.emit(app_closed_end);
    stop_live(live, "app_closed");
    end_run(live.agent_id, live.run_id, "interrupted", agent?.profile === "lead" ? lead_report(agent, report) : report);
  }
  flush_journals_sync();
  save_index_sync();
};
