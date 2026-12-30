import type { CompactionError, CompactionSource, ContextCalibration, TurnError } from "../../shared/chat.ts";
import { calibration_scale, measure_request, output_budget } from "../context/calibration.ts";
import { compacted_messages } from "../context/compact.ts";
import { compaction_request, note_continuation_text, removed_output_line } from "../context/compact-text.ts";
import { estimate_tokens } from "../context/estimate.ts";
import { drop_oldest_outputs, fit_window, full_window, type RemovedOutput } from "../context/window.ts";
import { is_retryable, ModelError } from "../model/errors.ts";
import { abortable_sleep } from "../model/transport.ts";
import type { ApiMessage, ApiUserMessage, RoundCallbacks, RoundRequest } from "../model/types.ts";
import { error_text } from "../storage/coerce.ts";
import type { ToolSpec } from "../tools/types.ts";
import { fit_request, round_profile } from "./round.ts";
import type { TurnSession } from "./session.ts";

export type CompactOutcome = { status: "done"; tokens: number } | { status: "failed"; error: CompactionError } | { status: "stopped" };

type NoteOutcome = { status: "written"; note: string } | { status: "failed"; error: CompactionError; retry: boolean } | { status: "stopped" };

type NoteRequest = { messages: ApiMessage[]; ask: ApiUserMessage; removed: RemovedOutput[]; tool_choice?: "none"; cut: boolean; rejections: number; written: string; last_piece: string };

type NoteReply = { text: string; finish_reason: string; called_tools: boolean; room_bound: boolean };

const quick_waits_ms = [2000, 5000, 10_000];

const slow_wait_ms = 60_000;

const slow_tries = 10;

const compaction_attempts = 1 + quick_waits_ms.length + slow_tries;

const note_room_fill = 0.9;

const ignore = () => undefined;

const round_specs = (session: TurnSession): ToolSpec[] => session.resolve_tools(round_profile(session)).map((tool) => tool.spec);

const turn_scope = (session: TurnSession) => `turn ${session.call_scope ?? session.message_id} in chat ${session.chat_id}`;

export const compaction_turn_error = (error: CompactionError): TurnError => ({ kind: error.kind === "empty_note" || error.kind === "note_cut_off" ? "internal" : error.kind, message: error.message });

const failure_of = (error: unknown): CompactionError =>
  error instanceof ModelError ? { kind: error.kind, message: error.message } : { kind: "internal", message: error_text(error) };

const listed_tokens = (output: RemovedOutput) => estimate_tokens(removed_output_line(output));

const request_copy = (message: ApiMessage): ApiMessage => (message.role === "user" && Array.isArray(message.content) ? { ...message, content: [...message.content] } : { ...message });

const list_removed = (session: TurnSession, note: NoteRequest, removed: RemovedOutput[]) => {
  note.removed.push(...removed);
  note.ask.content = compaction_request(session.compaction.audience, note.removed);
};

const fit_note = (session: TurnSession, note: NoteRequest, tools: ToolSpec[], calibration: ContextCalibration | null, fill: number): number => {
  const before = note.removed.length;
  const scale = calibration_scale(calibration);
  const fit = () => fit_window(note.messages, full_window(session.model), measure_request(note.messages, tools, session.model, calibration), listed_tokens, fill, scale);
  for (let removed = fit(); removed.length; removed = fit()) {
    list_removed(session, note, removed);
  }
  return note.removed.length - before;
};

const note_request = (session: TurnSession, api_messages: ApiMessage[], tools: ToolSpec[], calibration: ContextCalibration | null): NoteRequest => {
  const ask: ApiUserMessage = { role: "user", steer: true, content: compaction_request(session.compaction.audience) };
  const note: NoteRequest = { messages: [...api_messages.map(request_copy), ask], ask, removed: [], cut: false, rejections: 0, written: "", last_piece: "" };
  fit_note(session, note, tools, calibration, 1);
  return note;
};

const rejected_step = 0.02;

const steady_rejections = 6;

const drop_after_rejection = (session: TurnSession, note: NoteRequest): number => {
  note.rejections += 1;
  const share = note.rejections === 1 ? 0 : rejected_step * 2 ** Math.max(0, note.rejections - steady_rejections);
  const removed = drop_oldest_outputs(note.messages, session.model, Math.max(1, Math.round(full_window(session.model).context_length * share)), listed_tokens);
  list_removed(session, note, removed);
  return removed.length;
};

const continue_note = (note: NoteRequest, text: string) => {
  note.written += text;
  note.last_piece = text;
  note.messages.push({ role: "assistant", content: text }, { role: "user", steer: true, content: note_continuation_text });
};

const write_note = async (session: TurnSession, round: number, note: NoteRequest, tools: ToolSpec[], calibration: ContextCalibration | null): Promise<NoteReply> => {
  const request: RoundRequest = {
    model: session.model,
    effort: session.effort,
    messages: note.messages,
    tools,
    ...(note.tool_choice ? { tool_choice: note.tool_choice } : {}),
    ...(session.cache_key ? { cache_key: session.cache_key } : {}),
  };
  await fit_request(request);
  request.max_tokens = output_budget(request.messages, request.tools, session.model, calibration);
  const room_bound = request.max_tokens === undefined || request.max_tokens < session.model.max_output;
  const callbacks: RoundCallbacks = {
    on_text: ignore,
    on_reasoning: ignore,
    on_tool_draft: ignore,
    on_retry: ignore,
  };
  const result = await session.stream(request, callbacks, session.signal, { max_attempts: 1 });
  if (result.usage) {
    session.emit({ type: "usage", round, ...result.usage });
  }
  if (result.status !== "completed") {
    return { text: "", finish_reason: result.finish_reason, called_tools: false, room_bound };
  }
  return { text: result.content, finish_reason: result.finish_reason, called_tools: result.tool_calls.length > 0, room_bound };
};

const attempt_note = async (session: TurnSession, round: number, note: NoteRequest, tools: ToolSpec[], calibration: ContextCalibration | null): Promise<NoteOutcome> => {
  const unfinished = (retry: boolean): NoteOutcome => ({
    status: "failed",
    error: { kind: "note_cut_off", message: `${session.model.id} did not finish the compaction note` },
    retry,
  });
  try {
    for (;;) {
      const reply = await write_note(session, round, note, tools, calibration);
      if (session.signal.aborted) {
        return { status: "stopped" };
      }
      if (reply.finish_reason === "content_filter") {
        return { status: "failed", error: { kind: "policy", message: `${session.model.id} refused the compaction note` }, retry: false };
      }
      if (reply.called_tools && !note.tool_choice) {
        console.warn(`[turn] compaction request in round ${round} of ${turn_scope(session)} came back with a tool call instead of the note, sending it again with tools off`);
        note.tool_choice = "none";
        continue;
      }
      if (reply.called_tools) {
        return unfinished(!reply.text.trim());
      }
      if (reply.finish_reason === "length" && reply.room_bound && !note.cut) {
        note.cut = true;
        const removed = fit_note(session, note, tools, calibration, note_room_fill);
        if (removed > 0) {
          console.warn(`[turn] compaction note in round ${round} of ${turn_scope(session)} ran out of room, sending it again without the ${removed} oldest tool outputs to leave a tenth of the window for the note`);
          continue;
        }
      }
      if (note.written && !reply.text.trim()) {
        return unfinished(reply.finish_reason === "length");
      }
      if (reply.finish_reason === "length" && reply.text.trim()) {
        if (reply.text === note.last_piece) {
          return unfinished(false);
        }
        console.warn(`[turn] compaction note in round ${round} of ${turn_scope(session)} was cut off after ${note.written.length + reply.text.length} characters, asking for the rest`);
        continue_note(note, reply.text);
        fit_note(session, note, tools, calibration, note_room_fill);
        continue;
      }
      const text = (note.written + reply.text).trim();
      return text ? { status: "written", note: text } : { status: "failed", error: { kind: "empty_note", message: `${session.model.id} returned an empty compaction note` }, retry: true };
    }
  } catch (error) {
    if (session.signal.aborted) {
      return { status: "stopped" };
    }
    return { status: "failed", error: failure_of(error), retry: !(error instanceof ModelError) || is_retryable(error) };
  }
};

const attempt_fitting_note = async (session: TurnSession, round: number, note: NoteRequest, tools: ToolSpec[], calibration: ContextCalibration | null): Promise<NoteOutcome> => {
  for (;;) {
    const outcome = await attempt_note(session, round, note, tools, calibration);
    if (outcome.status !== "failed" || outcome.error.kind !== "context_limit") {
      return outcome;
    }
    const removed = drop_after_rejection(session, note);
    if (!removed) {
      return outcome;
    }
    console.warn(`[turn] compaction request in round ${round} of ${turn_scope(session)} exceeded the context window (${outcome.error.message}), sending it again without ${removed} more of the oldest tool outputs`);
  }
};

const note_with_retries = async (session: TurnSession, round: number, source: CompactionSource, note: NoteRequest, tools: ToolSpec[], calibration: ContextCalibration | null): Promise<NoteOutcome> => {
  const sleep = session.compaction.sleep ?? abortable_sleep;
  for (let attempt = 1; ; attempt += 1) {
    session.emit({ type: "compaction", round, status: "running", source, attempt, attempts: compaction_attempts });
    const outcome = await attempt_fitting_note(session, round, note, tools, calibration);
    if (outcome.status !== "failed") {
      return outcome;
    }
    const { kind, message } = outcome.error;
    console.error(`[turn] compaction attempt ${attempt} of ${compaction_attempts} in round ${round} of ${turn_scope(session)} failed (${kind}): ${message}`);
    if (!outcome.retry || attempt === compaction_attempts) {
      return outcome;
    }
    const wait_ms = quick_waits_ms[attempt - 1] ?? slow_wait_ms;
    session.emit({ type: "compaction", round, status: "waiting", source, attempt, attempts: compaction_attempts, error: outcome.error, wait_ms });
    await sleep(wait_ms, session.signal);
    if (session.signal.aborted) {
      return { status: "stopped" };
    }
  }
};

export const compact_context = async (
  session: TurnSession,
  round: number,
  api_messages: ApiMessage[],
  source: CompactionSource,
  calibration: ContextCalibration | null,
): Promise<CompactOutcome> => {
  try {
    const tools = round_specs(session);
    const written = await note_with_retries(session, round, source, note_request(session, api_messages, tools, calibration), tools, calibration);
    if (written.status === "stopped") {
      return written;
    }
    if (written.status === "failed") {
      session.emit({ type: "compaction", round, status: "failed", source, error: written.error });
      return written;
    }
    const facts = await session.compaction.facts();
    const compacted = compacted_messages({ note: written.note, facts, audience: session.compaction.audience, history: api_messages.slice(1), model: session.model });
    await session.compaction.save?.({ note: written.note, facts, through_round: round - 1 });
    api_messages.splice(1, api_messages.length - 1, ...compacted);
    session.compaction.compacted?.(api_messages);
    session.emit({ type: "compaction", round, status: "done", source });
    return { status: "done", tokens: measure_request(api_messages, round_specs(session), session.model, calibration) };
  } catch (error) {
    if (session.signal.aborted) {
      return { status: "stopped" };
    }
    console.error(`[turn] compacting round ${round} of ${turn_scope(session)} failed:`, error);
    const failure = failure_of(error);
    session.emit({ type: "compaction", round, status: "failed", source, error: failure });
    return { status: "failed", error: failure };
  }
};
