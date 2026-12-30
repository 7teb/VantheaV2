import type { ModelEntry } from "../../shared/models.ts";
import type { StoredContext } from "../context/calibration.ts";
import { harness_facts } from "../context/facts.ts";
import { chat_project } from "../hooks/store.ts";
import { turn_hooks } from "../hooks/turn-hooks.ts";
import { is_headless } from "../app/runtime.ts";
import { wait_for_decision } from "../permissions/approvals.ts";
import { chat_decisions, merge_decisions, mirror_decision } from "../permissions/decisions.ts";
import { agent_review } from "../permissions/review-records.ts";
import type { Tool, ToolProfile } from "../tools/types.ts";
import { removed_tool_text } from "../turn/call.ts";
import { reject_feedback, run_options } from "../turn/run-options.ts";
import type { TurnNote, TurnSession } from "../turn/session.ts";
import { delegation_chain } from "./delegation.ts";
import { inherited_tools, type InheritedPrefix } from "./fork.ts";
import { agent_approval_key, keep_report, reachable_live, type LiveRun } from "./live.ts";
import { send_peer } from "./peers.ts";
import { inbox_note, peer_note, peer_status_note, roster_note, user_note, type Parent } from "./prompt.ts";
import type { AgentRecord, RunRecord } from "./records.ts";
import { deliver_update, has_team_notes, queue_digest, take_team_notes, wait_for_team } from "./reports.ts";
import { overlap_notes, roster_delta, roster_entries, roster_facts, type RosterEntry } from "./roster.ts";
import type { AgentDeps, RunContext } from "./runner.ts";
import { lead_of, parent_key, parent_phrase, running_members } from "./team.ts";
import { result_reminder, wants_result, workflow_agent_tools, type WorkflowAgentLink } from "./workflow-agent.ts";

export const parent_tools = (tools: Tool[], member: boolean): Tool[] => {
  const other = member ? "message_main_agent" : "message_lead";
  return tools.filter((tool) => tool.spec.name !== other);
};

export const allowed_tools = (tools: Tool[], agent: Pick<AgentRecord, "without_tools" | "chat_id" | "lead_id">): Tool[] =>
  parent_tools(tools, lead_of(agent) !== null).filter((tool) => !agent.without_tools.includes(tool.spec.name));

const parent_of = (agent: AgentRecord): Parent => (lead_of(agent) ? "lead" : "main");

const inbox_notes = (taken: LiveRun["inbox"], parent: Parent): TurnNote[] => [
  ...taken.flatMap((entry) => (entry.from === "main" ? [inbox_note(entry.text, parent)] : [])),
  ...taken.flatMap((entry) => (entry.from === "user" ? [user_note(entry, parent)] : [])),
  ...taken.flatMap((entry) => (entry.from === "peer" ? [peer_note(entry, Date.now(), parent)] : [])),
  ...taken.flatMap((entry) => (entry.from === "app" ? [peer_status_note(entry.text)] : [])),
];

const take_inbox = (live: LiveRun): LiveRun["inbox"] => {
  const taken = live.inbox;
  live.inbox = [];
  live.interrupts.taken();
  return taken;
};

const workflow_notes = (live: LiveRun, link: WorkflowAgentLink): TurnNote[] => {
  const taken = take_inbox(live);
  return [...inbox_notes(taken, "main"), ...result_reminder(link)];
};

const overlap_texts = (agent: AgentRecord, live: LiveRun, entries: RosterEntry[]): string[] => {
  const notes = overlap_notes(live, entries);
  for (const note of notes) {
    if (note.digest) {
      queue_digest(parent_key(agent), note.digest);
    }
  }
  return notes.map((note) => note.text);
};

const take_notes = (agent: AgentRecord, live: LiveRun): TurnNote[] => {
  const taken = take_inbox(live);
  const entries = roster_entries(live.chat_id);
  const roster = roster_delta(live, entries);
  return [
    ...inbox_notes(taken, parent_of(agent)),
    ...(agent.profile === "lead" ? take_team_notes(agent.agent_id) : []),
    ...(roster ? [roster_note(roster)] : []),
    ...overlap_texts(agent, live, entries).map(roster_note),
  ];
};

const message_main = (agent: AgentRecord, run: RunRecord, live: LiveRun, text: string): boolean => {
  if (live.stop_reason) {
    return false;
  }
  const lead = lead_of(agent);
  if (lead && !reachable_live(lead)) {
    return false;
  }
  deliver_update({ chat_id: agent.chat_id, agent_id: agent.agent_id, run_id: run.run_id, name: agent.name, text, ...(lead ? { lead_id: lead.agent_id } : {}) });
  return true;
};

const lead_idle = async (agent: AgentRecord, live: LiveRun): Promise<boolean> => {
  const input = () => live.inbox.length > 0 || has_team_notes(agent.agent_id);
  const team_runs = () => running_members(agent).length > 0;
  if (input()) {
    if (!team_runs() && !has_team_notes(agent.agent_id)) {
      keep_report(live);
    }
    return true;
  }
  if (!team_runs()) {
    return false;
  }
  const { signal } = live.controller;
  await wait_for_team(agent.agent_id, () => !input() && team_runs(), signal);
  return !signal.aborted && input();
};

const noting_media = (tool: Tool, live: LiveRun): Tool => ({
  ...tool,
  execute: async (ctx, raw) => {
    const result = await tool.execute(ctx, raw);
    if ((result.images?.length && ctx.model.vision) || result.audio) {
      live.media_calls.add(ctx.call_id);
    }
    return result;
  },
});

const agent_facts = (live: LiveRun, project_root: string): string =>
  [harness_facts(live.transcript.steps, [], project_root), roster_facts(live.chat_id, live.agent_id)].filter(Boolean).join("\n\n");

export const agent_session = (
  deps: AgentDeps,
  agent: AgentRecord,
  run: RunRecord,
  live: LiveRun,
  request: RunContext,
  model: ModelEntry,
  stored: StoredContext,
  prefix: InheritedPrefix | null,
): TurnSession => {
  const { stream, resolve_tools, side_model, review_call, reasoning_status } = deps;
  const lead = lead_of(agent);
  let inherited = prefix?.specs ?? null;
  const own_tools = (profile: ToolProfile): Tool[] => {
    const offered = allowed_tools(resolve_tools(profile, request.settings, model), agent).map((tool) => noting_media(tool, live));
    return request.workflow ? workflow_agent_tools(offered, request.workflow) : offered;
  };
  const refusal = (name: string): string =>
    agent.without_tools.includes(name)
      ? removed_tool_text(name, parent_phrase(agent))
      : `${name} is not a tool of your ${agent.profile} profile, so the call did not run. Continue without it; if the task cannot be done without it, report that as a blocker.`;
  return {
    chat_id: agent.chat_id,
    message_id: request.parent_message_id,
    user_request: request.user_request,
    get delegated_task() {
      return delegation_chain(agent, request.prompt, live);
    },
    project_root: request.project_root,
    settings: request.settings,
    model,
    effort: agent.effort,
    mode: request.mode,
    plan: false,
    signal: live.controller.signal,
    interrupts: live.interrupts,
    emit: live.emit,
    stream: async (round_request, callbacks, signal, transport) => {
      const result = await stream(round_request, callbacks, signal, transport);
      live.finish_reason = result.finish_reason;
      return result;
    },
    finished: (reason) => {
      live.finish_reason = reason;
    },
    resolve_tools: (profile) => (inherited ? inherited_tools(inherited, own_tools(profile), refusal) : own_tools(profile)),
    without_tools: { names: agent.without_tools, removed_by: parent_phrase(agent) },
    side_model,
    wait_decision: (call_id, request, on_update, call_signal) =>
      wait_for_decision({
        key: agent_approval_key(run.run_id),
        chat_id: agent.chat_id,
        call_id,
        request,
        signal: call_signal,
        on_update,
        queue: is_headless() ? undefined : agent.chat_id,
        reject_feedback: run_options(agent.chat_id)?.approvals === "reject" ? reject_feedback : undefined,
      }),
    review: agent_review(
      {
        chat_id: agent.chat_id,
        agent_id: agent.agent_id,
        name: agent.name,
        ...(lead ? { lead: { id: lead.agent_id, name: lead.name } } : {}),
        parent_message_id: request.parent_message_id,
        parent_call_id: request.parent_call_id,
        live_steps: () => live.transcript.steps.filter((step) => step.kind === "tool"),
      },
      review_call,
      model,
    ),
    human_decisions: async () =>
      merge_decisions(await chat_decisions(agent.chat_id), live.transcript.steps.flatMap((step) => (step.kind === "tool" ? (step.decisions ?? []) : []))),
    mirror_decision: (decision) => mirror_decision(agent.chat_id, request.parent_message_id, request.parent_call_id, decision),
    profile: agent.profile,
    call_scope: run.run_id,
    cache_key: `${agent.chat_id}:${agent.agent_id}`,
    take_notes: () => (request.workflow ? workflow_notes(live, request.workflow) : take_notes(agent, live)),
    idle: async () => {
      if (agent.profile === "lead") {
        return lead_idle(agent, live);
      }
      if (live.inbox.length) {
        keep_report(live);
        return true;
      }
      if (request.workflow && wants_result(request.workflow) && !live.controller.signal.aborted) {
        request.workflow.reminder_due = true;
        return true;
      }
      return false;
    },
    message_main: (text) => message_main(agent, run, live, text),
    send_peer: (peer_request) => send_peer({ agent, live }, peer_request),
    compaction: {
      audience: "agent",
      facts: async () => agent_facts(live, request.project_root),
      ...(prefix
        ? {
            compacted: (api_messages) => {
              inherited = null;
              api_messages[0] = { role: "system", content: prefix.system };
            },
          }
        : {}),
    },
    stored_context: stored,
    reasoning_status,
    hooks: turn_hooks({
      chat_id: agent.chat_id,
      turn_id: run.run_id,
      cwd: request.project_root,
      project_path: chat_project(agent.chat_id),
      mode: request.mode,
      plan: false,
      agent: { id: agent.agent_id, name: agent.name, profile: agent.profile },
      emit: live.emit,
      signal: live.controller.signal,
    }),
  };
};
