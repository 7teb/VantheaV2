import { randomUUID } from "node:crypto";
import { approval_skip_ms, skips_unanswered } from "../../shared/approval.ts";
import type { StepAudio, StepImage, ToolProgress } from "../../shared/chat.ts";
import type { ToolEndStatus } from "../../shared/events.ts";
import type { ToolFailure } from "../../shared/tool-failure.ts";
import type { ToolView } from "../../shared/tool-view.ts";
import { last_human_id, note_human_answer } from "../permissions/context.ts";
import { human_decision } from "../permissions/decisions.ts";
import { error_text } from "../storage/coerce.ts";
import { cap_text, result_cap_tokens } from "../context/estimate.ts";
import { image_rules } from "../model/image-limits.ts";
import { as_record } from "../model/json.ts";
import type { RoundToolCall } from "../model/types.ts";
import { failure_of, type ReviewModelCall, type Tool, type ToolAudio, type ToolContext, type ToolImage, type ToolProfile } from "../tools/types.ts";
import { unoffered_text } from "../tools/unoffered.ts";
import { audio_part, image_url, type CarrierItem } from "./carriers.ts";
import type { HookCall } from "../hooks/input.ts";
import type { PostToolGate } from "../hooks/turn-hooks.ts";
import type { Emitter, TurnSession } from "./session.ts";

const progress_interval_ms = 100;

export const engine_call_id = (round: number, index: number) => `c${round}_${index}`;

export const api_call_id = (scope: string, call_id: string) => `call_${scope.replace(/[^A-Za-z0-9]/g, "").slice(-8)}_${call_id}`;

export const details_with_api_ids = (details: unknown[], calls: RoundToolCall[], scope: string, round: number): unknown[] => {
  const ids = new Map<string, string>();
  for (const [position, call] of calls.entries()) {
    if (call.id) {
      ids.set(call.id, api_call_id(scope, engine_call_id(round, position)));
    }
  }
  if (!ids.size) {
    return details;
  }
  return details.map((detail) => {
    const record = as_record(detail);
    const id = typeof record?.id === "string" ? ids.get(record.id) : undefined;
    return record && id ? { ...record, id } : detail;
  });
};

export const parse_args = (raw: string): Record<string, unknown> | null => {
  try {
    const parsed: unknown = JSON.parse(raw.trim() || "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    console.warn(`[turn] tool arguments are not a JSON object: ${raw.slice(0, 200)}`);
    return null;
  } catch (error) {
    console.warn(`[turn] tool arguments are not valid JSON (${error_text(error)}): ${raw.slice(0, 200)}`);
    return null;
  }
};

const invalid_args_text = (name: string) =>
  `The arguments for ${name} were not a valid JSON object, most often because the response hit the output length limit and was cut off. The tool did not run. Call it again with complete arguments, and split very large content across several smaller calls.`;

export const removed_tool_text = (name: string, removed_by: string) =>
  `${name} was removed from your tools by ${removed_by}, so the call did not run. Continue without it; if the task cannot be done without it, report that as a blocker.`;

const throttled_progress = (emit: Emitter, call_id: string): ((progress: ToolProgress) => void) => {
  let last = 0;
  let phase: ToolProgress["phase"];
  return (progress) => {
    if (progress.phase === phase) {
      const now = Date.now();
      if (now - last < progress_interval_ms) {
        return;
      }
      last = now;
    }
    phase = progress.phase;
    emit({ type: "tool_progress", call_id, progress });
  };
};

const traced_progress = (report: (progress: ToolProgress) => void, trace: { tail: string }) => (progress: ToolProgress) => {
  trace.tail = progress.output_tail ?? trace.tail;
  report(progress);
};

type ToolOutcome = { aborted: boolean; started?: boolean; status: ToolEndStatus; result_text: string; view: ToolView | null; error: string | null; failure?: ToolFailure; images: ToolImage[]; audio?: ToolAudio };

type Kept<T> = { stored: T[]; carried: CarrierItem[]; note: string };

export type EngineCall = RoundToolCall & { engine_id: string; args: Record<string, unknown> | null; tool: Tool | null };

export type CallResult = { aborted: true; started: boolean; tail: string } | { aborted: false; status: ToolEndStatus; result_text: string; carried: CarrierItem[]; plan: boolean };

type CallTrace = { waiting: boolean; tail: string };

const while_waiting = async <T>(trace: CallTrace, signal: AbortSignal, work: () => Promise<T>): Promise<T> => {
  trace.waiting = true;
  try {
    return await work();
  } finally {
    trace.waiting = signal.aborted;
  }
};

const review_call = (session: TurnSession, trace: CallTrace): ReviewModelCall => {
  const call: ReviewModelCall = (...request) => while_waiting(trace, session.signal, () => session.review.call(...request));
  const room = session.review.call.prompt_room;
  if (room) {
    call.prompt_room = () => while_waiting(trace, session.signal, room);
  }
  return call;
};

export type CallReadings = Pick<ToolContext, "context" | "request">;

const build_context = (session: TurnSession, call_id: string, profile: ToolProfile, image_count: number, readings: CallReadings, trace: CallTrace): ToolContext => ({
  chat_id: session.chat_id,
  turn_id: session.message_id,
  call_id,
  project_root: session.project_root,
  user_request: session.user_request,
  human_decisions: session.human_decisions,
  get delegated_task() { return session.delegated_task; },
  mode: session.mode,
  profile,
  model: session.model,
  image_fit: image_rules(session.model, image_count),
  settings: session.settings,
  signal: session.signal,
  progress: traced_progress(throttled_progress(session.emit, call_id), trace),
  approve: async (request) => {
    const pending = {
      ...request,
      request_id: randomUUID(),
      ...(skips_unanswered(request) ? { expires_at: Date.now() + approval_skip_ms } : {}),
    };
    session.emit({ type: "tool_approval", call_id, request: pending });
    const decision = await while_waiting(trace, session.signal, () =>
      session.wait_decision(
        call_id,
        pending,
        (held) => session.emit({ type: "tool_approval", call_id, request: held }),
        session.signal,
      ),
    );
    session.signal.throwIfAborted();
    const record = human_decision(request, decision, session.review.actor, last_human_id(session.chat_id));
    session.emit({ type: "tool_decision", call_id, decision: record });
    if (!record.expired) {
      note_human_answer(session.chat_id, record.id, record.at);
    }
    await session.mirror_decision?.(record);
    session.emit({ type: "tool_start", call_id });
    return decision;
  },
  side_model: session.side_model,
  review: {
    actor: session.review.actor,
    ...(session.review.lead ? { lead: session.review.lead } : {}),
    model: session.review.model,
    call: review_call(session, trace),
    history: session.review.history,
    record: async (entry) => {
      session.emit({ type: "tool_review", call_id, review: entry });
      await session.review.mirror?.(entry);
    },
  },
  message_main: session.message_main ?? null,
  send_peer: session.send_peer ?? null,
  context: readings.context,
  request: readings.request,
});

const execute_tool = async (
  session: TurnSession,
  tool: Tool | null,
  call_id: string,
  name: string,
  args: Record<string, unknown> | null,
  profile: ToolProfile,
  image_count: number,
  readings: CallReadings,
  trace: CallTrace,
): Promise<ToolOutcome> => {
  if (!tool) {
    const removed = session.without_tools;
    const message = removed?.names.includes(name) ? removed_tool_text(name, removed.removed_by) : (unoffered_text.get(name) ?? `Unknown tool: ${name}`);
    return { aborted: false, status: "failed", result_text: cap_text(message, result_cap_tokens), view: null, error: message, images: [] };
  }
  if (!args) {
    const message = invalid_args_text(name);
    return { aborted: false, status: "failed", result_text: message, view: null, error: message, images: [] };
  }
  try {
    const result = await tool.execute(build_context(session, call_id, profile, image_count, readings, trace), args);
    if (session.signal.aborted && trace.waiting) {
      return { aborted: true, started: false, status: "cancelled", result_text: "", view: null, error: null, images: [] };
    }
    return {
      aborted: false,
      status: result.status,
      result_text: cap_text(result.text, result_cap_tokens),
      view: result.view,
      error: result.status === "failed" ? result.text.slice(0, 2000) : null,
      ...(result.status === "failed" && result.failure ? { failure: result.failure } : {}),
      images: result.images ?? [],
      ...(result.audio ? { audio: result.audio } : {}),
    };
  } catch (error) {
    if (session.signal.aborted) {
      return { aborted: true, started: !trace.waiting, status: "cancelled", result_text: "", view: null, error: null, images: [] };
    }
    const message = error_text(error);
    console.error(`[turn] tool ${name} threw on args ${JSON.stringify(args).slice(0, 200)}:`, error);
    const failure = failure_of(error);
    return { aborted: false, status: "failed", result_text: cap_text(message, result_cap_tokens), view: null, error: message, ...(failure ? { failure } : {}), images: [] };
  }
};

const keep_images = async (session: TurnSession, call_id: string, images: ToolImage[]): Promise<Kept<StepImage>> => {
  if (!images.length || !session.model.vision) {
    return { stored: [], carried: [], note: "" };
  }
  const carried = images.map((image) => ({ label: image.label, url: image_url(image.bytes, image.mime) }));
  if (!session.store_images) {
    return { stored: [], carried, note: "" };
  }
  try {
    const ids = await session.store_images(images);
    return { stored: images.map((image, at) => ({ id: ids[at], label: image.label })), carried, note: "" };
  } catch (error) {
    console.error(`[turn] storing ${images.length} images of call ${call_id} in chat ${session.chat_id} failed:`, error);
    return { stored: [], carried: [], note: `[The screenshots of this call could not be stored and are not attached: ${error_text(error)}.]` };
  }
};

const keep_audio = async (session: TurnSession, call_id: string, audio: ToolAudio | undefined): Promise<Kept<StepAudio>> => {
  if (!audio) {
    return { stored: [], carried: [], note: "" };
  }
  const { bytes, format, seconds, label } = audio;
  const carried = [{ label, audio: audio_part(session.model, { data: bytes.toString("base64"), format }, seconds) }];
  if (!session.store_audio) {
    return { stored: [], carried, note: "" };
  }
  try {
    return { stored: [{ id: await session.store_audio(bytes, format), label, seconds }], carried, note: "" };
  } catch (error) {
    console.error(`[turn] storing the audio of call ${call_id} in chat ${session.chat_id} failed:`, error);
    return { stored: [], carried: [], note: `[The audio of this call could not be stored and is not attached: ${error_text(error)}.]` };
  }
};

const hook_call = (session: TurnSession, call: EngineCall): HookCall | null =>
  session.hooks && call.tool && call.args ? { name: call.name, args: call.args, tool_use_id: api_call_id(session.call_scope ?? session.message_id, call.engine_id) } : null;

const after_hooks = (session: TurnSession, hooked: HookCall | null, outcome: ToolOutcome, duration_ms: number): Promise<PostToolGate> | null =>
  hooked && session.hooks && (outcome.status === "done" || outcome.status === "failed")
    ? session.hooks.post_tool(hooked, { status: outcome.status, text: outcome.result_text, view: outcome.view, duration_ms })
    : null;

export const run_call = async (session: TurnSession, call: EngineCall, profile: ToolProfile, image_count: number, readings: CallReadings): Promise<CallResult> => {
  session.emit({ type: "tool_start", call_id: call.engine_id });
  const hooked = hook_call(session, call);
  const pre = hooked && session.hooks ? await session.hooks.pre_tool(hooked) : null;
  if (pre?.kind === "aborted") {
    return { aborted: true, started: false, tail: "" };
  }
  if (pre?.kind === "blocked") {
    session.emit({ type: "tool_end", call_id: call.engine_id, status: "denied", view: null, error: null, result_text: pre.text, hooks: pre.runs });
    return { aborted: false, status: "denied", result_text: pre.text, carried: [], plan: false };
  }
  if (session.interrupts?.signal().aborted) {
    return { aborted: true, started: false, tail: "" };
  }
  const started = Date.now();
  const trace: CallTrace = { waiting: false, tail: "" };
  const outcome = await execute_tool(session, call.tool, call.engine_id, call.name, call.args, profile, image_count, readings, trace);
  if (outcome.aborted) {
    return { aborted: true, started: outcome.started === true, tail: trace.tail };
  }
  const post = await after_hooks(session, hooked, outcome, Date.now() - started);
  const finished = post?.kind === "done" ? post : null;
  const runs = [...(pre?.runs ?? []), ...(finished?.runs ?? [])];
  const tool_text = finished?.result_text ?? outcome.result_text;
  const kept = await keep_images(session, call.engine_id, outcome.images);
  const heard = await keep_audio(session, call.engine_id, outcome.audio);
  const result_text = [tool_text, kept.note, heard.note].filter(Boolean).join("\n");
  session.emit({
    type: "tool_end",
    call_id: call.engine_id,
    status: outcome.status,
    view: outcome.view,
    error: outcome.error,
    ...(outcome.failure ? { failure: outcome.failure } : {}),
    result_text,
    ...(kept.stored.length ? { images: kept.stored } : {}),
    ...(heard.stored.length ? { audio: heard.stored } : {}),
    ...(runs.length ? { hooks: runs } : {}),
  });
  return { aborted: false, status: outcome.status, result_text, carried: [...kept.carried, ...heard.carried], plan: call.name === "present_plan" && outcome.status === "done" };
};
