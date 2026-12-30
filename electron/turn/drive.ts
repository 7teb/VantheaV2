import type { Message, UserOrigin } from "../../shared/chat.ts";
import { passed_prompts, without_blocked_prompts } from "../../shared/hook-notes.ts";
import type { SendRequest } from "../../shared/ipc/chats.ts";
import type { ModelEntry } from "../../shared/models.ts";
import { take_agent_notes, wait_for_input } from "../agents/reports.ts";
import { roster_facts } from "../agents/roster.ts";
import { claude_plan_serves } from "../billing/claude.ts";
import { claude_session_of, set_claude_session } from "../chats/claude-session.ts";
import { flush_chat, get_chat, set_streaming, set_summary, update_message } from "../chats/store.ts";
import { stored_context } from "../context/calibration.ts";
import { release_computer } from "../computer/service.ts";
import { harness_facts } from "../context/facts.ts";
import type { HookIdentity } from "../hooks/input.ts";
import { prompt_hooks, turn_hooks } from "../hooks/turn-hooks.ts";
import { server_of_tool } from "../mcp/servers.ts";
import { save_tool_audio, save_tool_images } from "../media/files.ts";
import { model_catalog } from "../model/catalog-file.ts";
import { stream_model } from "../model/provider.ts";
import type { ApiMessage } from "../model/types.ts";
import { cancel_chat, wait_for_decision } from "../permissions/approvals.ts";
import { human_requests_of, set_authorization } from "../permissions/context.ts";
import { chat_decisions } from "../permissions/decisions.ts";
import { instruction_snapshot } from "../permissions/instruction-files.ts";
import { main_review } from "../permissions/review-records.ts";
import { chat_written } from "../permissions/written-files.ts";
import { build_system_prompt } from "../prompts/index.ts";
import { take_main_steer } from "../questions/answers.ts";
import { get_settings } from "../settings/store.ts";
import { side_model } from "../side/model.ts";
import { reasoning_status_call } from "../side/reasoning-status.ts";
import { review_call } from "../side/review.ts";
import { start_title } from "../side/title.ts";
import { describe_attachment_image } from "../side/vision.ts";
import { error_text } from "../storage/coerce.ts";
import { suggest_next_message, type FinishedTurn } from "../suggest/index.ts";
import { defer_mcp, is_mcp_tool } from "../tools/mcp/deferred.ts";
import { mcp_tools } from "../tools/mcp/tools.ts";
import { tools_for } from "../tools/registry.ts";
import { turn_diffs } from "../turn-diff/index.ts";
import { admit_steers, drop_untaken_steers, unregister_active, type ActiveTurn } from "./active.ts";
import { carried_todos_note } from "./carried-todos.ts";
import { run_claude_turn, type ClaudeTurnInput } from "./claude/drive.ts";
import { claude_session_resumable } from "./claude/sessions.ts";
import { unsent_turn } from "./claude/unread.ts";
import { model_switch_note } from "./model-switch.ts";
import { build_api_messages, replay_note } from "./history.ts";
import { run_compaction_turn, run_turn_loop } from "./loop.ts";
import { reject_feedback, run_options } from "./run-options.ts";
import type { CompactionHooks, OpeningNotes, TurnNote, TurnSession } from "./session.ts";
import { admit_steer } from "./steer-admission.ts";
import { note_newest_user } from "./vision-notes.ts";

export type TurnPlan = {
  chat_id: string;
  message_id: string;
  model: ModelEntry;
  effort: string;
  major: boolean;
  mode: SendRequest["mode"];
  plan: boolean;
  compact_only: boolean;
  user_request: string;
  project_root: string;
  origin: UserOrigin;
  notes?: OpeningNotes;
};

let turn_finished: ((chat_id: string, message_id: string) => void) | null = null;

export const set_turn_finished_hook = (fn: (chat_id: string, message_id: string) => void): void => {
  turn_finished = fn;
};

let event_notes: ((chat_id: string) => TurnNote[]) | null = null;

export const set_event_notes_hook = (fn: (chat_id: string) => TurnNote[]): void => {
  event_notes = fn;
};

const run_finished_hook = (chat_id: string, message_id: string) => {
  try {
    turn_finished?.(chat_id, message_id);
  } catch (error) {
    console.error(`[turn] turn-finished hook for chat ${chat_id} failed:`, error);
  }
};

const chat_compaction = ({ chat_id, message_id, project_root }: TurnPlan): CompactionHooks => ({
  audience: "user",
  facts: async () => {
    const chat = await get_chat(chat_id);
    const steps = (chat?.messages ?? []).flatMap((message) => (message.role === "assistant" ? message.steps : []));
    return [harness_facts(steps, chat_written(chat_id), project_root), roster_facts(chat_id, null)].filter(Boolean).join("\n\n");
  },
  save: ({ note, facts, through_round }) => set_summary(chat_id, { text: note, through_message_id: message_id, through_round, facts }),
});

const opening_hooks = async (plan: TurnPlan, identity: HookIdentity, messages: Message[]): Promise<TurnNote[] | null> => {
  if (plan.compact_only) {
    return [];
  }
  const gate = await prompt_hooks(identity, plan.user_request, plan.origin);
  if (gate.kind === "aborted") {
    identity.emit({ type: "end", status: "stopped", error: { kind: "hook", message: "stopped before the UserPromptSubmit hooks finished" } });
    await keep_claude_session(plan);
    return null;
  }
  if (gate.kind === "blocked") {
    identity.emit({ type: "end", status: "blocked", error: gate.error });
    return null;
  }
  if (!identity.signal.aborted && passed_prompts(messages).length === 1) {
    start_title(plan.chat_id, plan.user_request);
  }
  return gate.notes;
};

const fresh_count = (api_messages: ApiMessage[], history: Message[], previous: number): number => {
  const count = history.length - previous - 1;
  const last = history[previous];
  const note = last?.role === "assistant" ? replay_note(last) : null;
  const before = api_messages[api_messages.length - count - 1];
  return note !== null && before?.role === "user" && before.content === note ? count + 1 : count;
};

const claude_input = async (plan: TurnPlan, api_messages: ApiMessage[], history: Message[], title: string): Promise<ClaudeTurnInput> => {
  const previous = history.findLastIndex((message) => message.role === "assistant");
  return {
    api_messages,
    fresh_count: fresh_count(api_messages, history, previous),
    compact_only: plan.compact_only,
    title: title || plan.user_request.slice(0, 80),
    turn_id: plan.message_id,
    previous_turn_id: history[previous]?.id ?? null,
    stored: await claude_session_of(plan.chat_id),
    save: (ref) => set_claude_session(plan.chat_id, ref),
  };
};

const keep_claude_session = async (plan: TurnPlan): Promise<void> => {
  if (!claude_plan_serves(plan.model)) {
    return;
  }
  try {
    const chat = await get_chat(plan.chat_id);
    if (!chat) {
      return;
    }
    const history = without_blocked_prompts(chat.messages.filter((message) => message.id !== plan.message_id));
    const api_messages = await build_api_messages({ system: "", summary: chat.summary, messages: history, model: plan.model, agent_tools: false });
    const input = await claude_input(plan, api_messages, history, chat.title);
    if (input.stored && claude_session_resumable(input.stored, plan.project_root, input.previous_turn_id)) {
      await input.save(unsent_turn(input.stored, input, api_messages.length, []));
    }
  } catch (error) {
    console.error(`[turn] keeping the Claude Code session of chat ${plan.chat_id} after the stopped turn ${plan.message_id} failed:`, error);
  }
};

export const drive = async (plan: TurnPlan, turn: ActiveTurn): Promise<void> => {
  const signal = turn.controller.signal;
  let finished: FinishedTurn | null = null;
  try {
    const loaded = await get_chat(plan.chat_id);
    if (!loaded) {
      throw new Error(`chat ${plan.chat_id} is no longer available`);
    }
    const identity: HookIdentity = {
      chat_id: plan.chat_id,
      turn_id: plan.message_id,
      cwd: plan.project_root,
      project_path: loaded.project_path,
      mode: plan.mode,
      plan: plan.plan,
      agent: null,
      emit: turn.emit,
      signal,
      mcp_server: server_of_tool,
    };
    const prompt_notes = await opening_hooks(plan, identity, loaded.messages);
    if (!prompt_notes) {
      return;
    }
    signal.throwIfAborted();
    const settings = get_settings();
    const noted = await note_newest_user(
      loaded.messages.filter((message) => message.id !== plan.message_id),
      plan.model,
      signal,
      describe_attachment_image,
      (user) => update_message(plan.chat_id, user.id, () => user),
    );
    const history = without_blocked_prompts(noted);
    set_authorization(plan.chat_id, history);
    await instruction_snapshot(plan.chat_id, plan.project_root, human_requests_of(plan.chat_id));
    const hooks = turn_hooks(identity);
    const admitted = admit_steers(turn, (steer) => admit_steer({ chat_id: plan.chat_id, model: plan.model, signal, describe: describe_attachment_image, check: hooks.check_steer }, steer));
    const profile = plan.plan ? "plan" : "main";
    const all_tools = tools_for(profile, settings, plan.model, mcp_tools());
    const offered = defer_mcp(all_tools);
    const agent_tools = offered.some((tool) => tool.spec.name === "continue_agent");
    const claude = claude_plan_serves(plan.model);
    const system = await build_system_prompt({
      model: plan.model,
      settings,
      mode: plan.mode,
      plan: plan.plan,
      personality: settings.personality,
      project_root: plan.project_root,
      chat_id: plan.chat_id,
      tools: offered,
      user_attachments: true,
      major: plan.major,
      deferred_mcp: all_tools.filter(is_mcp_tool).map((tool) => tool.spec.name),
      role: null,
      claude_plan: claude,
    });
    const api_messages = await build_api_messages({ system, summary: loaded.summary, messages: history, model: plan.model, agent_tools });
    const carried = offered.some((tool) => tool.spec.name === "update_todos") ? carried_todos_note(history) : null;
    const switched = model_switch_note(history, plan.model, await model_catalog());
    const plan_notes = plan.notes?.(new Set(offered.map((tool) => tool.spec.name))) ?? [];
    let opening_notes: TurnNote[] = [...prompt_notes, ...plan_notes, ...[switched, carried].filter((note): note is TurnNote => note !== null)];
    const session: TurnSession = {
      chat_id: plan.chat_id,
      message_id: plan.message_id,
      cache_key: plan.chat_id,
      user_request: plan.user_request,
      project_root: plan.project_root,
      settings,
      model: plan.model,
      effort: plan.effort,
      mode: plan.mode,
      plan: plan.plan,
      signal,
      emit: turn.emit,
      stream: stream_model,
      resolve_tools: (p) => defer_mcp(tools_for(p, settings, plan.model, mcp_tools())),
      side_model,
      wait_decision: (call_id, request, on_update, call_signal) =>
        wait_for_decision({
          key: plan.chat_id,
          chat_id: plan.chat_id,
          call_id,
          request,
          signal: call_signal,
          on_update,
          reject_feedback: run_options(plan.chat_id)?.approvals === "reject" ? reject_feedback : undefined,
        }),
      review: main_review(plan.chat_id, review_call, plan.model),
      human_decisions: () => chat_decisions(plan.chat_id),
      steers: {
        next: () => turn.steers[0] ?? null,
        noted: admitted,
        take: (steer_id, answer) => {
          take_main_steer(plan.chat_id, steer_id, answer);
        },
      },
      take_notes: () => {
        if (turn.ended || (claude && signal.aborted)) {
          return [];
        }
        const notes = [...opening_notes, ...take_agent_notes(plan.chat_id, agent_tools), ...(event_notes?.(plan.chat_id) ?? [])];
        opening_notes = [];
        return notes;
      },
      idle: () => wait_for_input(plan.chat_id, plan.major, signal),
      store_images: save_tool_images,
      store_audio: save_tool_audio,
      compaction: chat_compaction(plan),
      stored_context: stored_context(history, plan.model.id),
      reasoning_status: reasoning_status_call,
      before_tools: () => turn_diffs.ready(plan.chat_id, plan.message_id, signal),
      hooks,
    };
    if (claude) {
      await run_claude_turn(session, await claude_input(plan, api_messages, history, loaded.title));
    } else {
      await (plan.compact_only ? run_compaction_turn(session, api_messages) : run_turn_loop(session, api_messages));
    }
    if (!plan.compact_only && !plan.plan && plan.origin !== "scheduled" && !run_options(plan.chat_id)) {
      finished = { session, api_messages, claude };
    }
  } catch (error) {
    if (signal.aborted) {
      turn.emit({ type: "end", status: "stopped", error: null });
      await keep_claude_session(plan);
      return;
    }
    console.error(`[turn] turn ${plan.message_id} in chat ${plan.chat_id} failed to run:`, error);
    turn.emit({ type: "end", status: "failed", error: { kind: "internal", message: error_text(error) } });
  } finally {
    release_computer(plan.chat_id, plan.message_id);
    if (!plan.compact_only) turn_diffs.end(plan.chat_id, plan.message_id);
    drop_untaken_steers(plan.chat_id, turn);
    set_streaming(plan.chat_id, false);
    unregister_active(plan.chat_id, plan.message_id);
    cancel_chat(plan.chat_id);
    try {
      await flush_chat(plan.chat_id);
    } catch (error) {
      console.error(`[turn] saving chat ${plan.chat_id} after turn ${plan.message_id} failed:`, error);
    }
    run_finished_hook(plan.chat_id, plan.message_id);
    if (finished) {
      void suggest_next_message(finished);
    }
  }
};
