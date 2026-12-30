import type { MessageUsage, ReasoningStep, Step, ToolProgress, ToolStep } from "./chat.ts";
import type { Sequenced, StreamEventBody, TranscriptState } from "./events.ts";
import { lines_after } from "./tool-drafts.ts";

type Event = Sequenced & StreamEventBody;

type DraftEvent = Extract<Event, { type: "tool_draft" }>;

const after_thinking = new Set<Event["type"]>(["tool_draft", "tool_call", "retry", "response_cut", "end"]);

const ends_thinking = (event: Event): boolean => (event.type === "text" || event.type === "reasoning" ? event.delta !== "" : after_thinking.has(event.type));

const open_tool_statuses = new Set<ToolStep["status"]>(["queued", "running", "awaiting_approval"]);

const end_reasoning = (step: ReasoningStep, at: number): ReasoningStep => ({ ...step, ended_at: at });

const open_reasoning = (step: Step): step is ReasoningStep => step.kind === "reasoning" && step.ended_at === null;

const close_reasoning = (steps: Step[], at: number): Step[] =>
  steps.some(open_reasoning)
    ? steps.flatMap((step): Step[] => {
        if (!open_reasoning(step)) {
          return [step];
        }
        return step.text.trim() ? [end_reasoning(step, at)] : [];
      })
    : steps;

const update_tool = (steps: Step[], match: (step: ToolStep) => boolean, patch: (step: ToolStep) => ToolStep): Step[] =>
  steps.map((step) => (step.kind === "tool" && match(step) ? patch(step) : step));

const has_tool = (steps: Step[], match: (step: ToolStep) => boolean) => steps.some((step) => step.kind === "tool" && match(step));

const empty_tool = (round: number, index: number): ToolStep => ({
  id: `tool:${round}:${index}`,
  round,
  kind: "tool",
  index,
  call_id: "",
  name: "",
  args: {},
  status: "drafting",
  progress: null,
  approval: null,
  view: null,
  error: null,
  result_text: "",
  started_at: null,
  ended_at: null,
});

const draft_progress = (progress: ToolProgress | null, event: DraftEvent): ToolProgress => {
  const delta = event.delta ?? "";
  const text = (progress?.draft_text ?? "") + delta;
  const path = event.path ?? progress?.draft_path;
  const old_text = event.old_text ?? progress?.draft_old;
  const lines_before = progress?.draft_text ? (progress.lines ?? 0) : 0;
  return {
    label: "",
    lines: text ? lines_after(lines_before, delta) : event.lines,
    output_tail: null,
    ...(text ? { draft_text: text } : {}),
    ...(path !== undefined ? { draft_path: path } : {}),
    ...(old_text !== undefined ? { draft_old: old_text } : {}),
  };
};

const append_text = (steps: Step[], event: Extract<Event, { type: "text" }>): Step[] => {
  const last = steps.at(-1);
  if (last?.kind === "text" && last.round === event.round) {
    return steps.with(-1, { ...last, text: last.text + event.delta });
  }
  return [...steps, { id: `text:${event.seq}`, round: event.round, kind: "text", text: event.delta }];
};

const append_reasoning = (steps: Step[], event: Extract<Event, { type: "reasoning" }>): Step[] => {
  const last = steps.at(-1);
  if (last?.kind === "reasoning" && last.round === event.round && last.ended_at === null) {
    return steps.with(-1, { ...last, text: last.text + event.delta });
  }
  return [
    ...steps,
    { id: `reasoning:${event.seq}`, round: event.round, kind: "reasoning", text: event.delta, started_at: event.at, ended_at: null },
  ];
};

const set_reasoning_status = (steps: Step[], event: Extract<Event, { type: "reasoning_status" }>): Step[] => {
  const target = steps.findLast((step): step is ReasoningStep => step.kind === "reasoning" && step.round === event.round && step.text.trim() !== "");
  if (!target) {
    return steps;
  }
  return steps.map((step) => (step === target ? { ...target, status_line: event.text } : step));
};

const reasoning_to_text = (steps: Step[], round: number): Step[] =>
  steps.map((step) => (step.kind === "reasoning" && step.round === round ? { id: step.id, round, kind: "text", text: step.text } : step));

const drop_attempt = (steps: Step[], round: number): Step[] =>
  steps.filter((step) => {
    if (step.round !== round) {
      return true;
    }
    if (step.kind === "text" || step.kind === "reasoning") {
      return false;
    }
    return !(step.kind === "tool" && step.status === "drafting");
  });

const settle_step = (step: Step, at: number): Step => {
  if (step.kind === "tool" && open_tool_statuses.has(step.status)) {
    return { ...step, status: "cancelled", approval: null, ended_at: at };
  }
  if (step.kind === "compaction" && (step.status === "running" || step.status === "waiting")) {
    return { ...step, status: "interrupted" };
  }
  return step;
};

const no_usage: MessageUsage = { prompt_tokens: 0, completion_tokens: 0, reasoning_tokens: 0, cached_tokens: 0, cache_write_tokens: 0, rounds: 0 };

const add_usage = (usage: MessageUsage | undefined, event: Extract<Event, { type: "usage" }>): MessageUsage => {
  const before = usage ?? no_usage;
  return {
    prompt_tokens: before.prompt_tokens + event.prompt_tokens,
    completion_tokens: before.completion_tokens + event.completion_tokens,
    reasoning_tokens: before.reasoning_tokens + event.reasoning_tokens,
    cached_tokens: before.cached_tokens + event.cached_tokens,
    cache_write_tokens: before.cache_write_tokens + event.cache_write_tokens,
    rounds: before.rounds + 1,
  };
};

const settle_steps = (steps: Step[], at: number): Step[] =>
  close_reasoning(steps, at)
    .filter((step) => !(step.kind === "tool" && step.status === "drafting"))
    .map((step) => settle_step(step, at));

const without_thinking = <T extends TranscriptState>(state: T): T => {
  if (state.thinking_tokens === undefined) {
    return state;
  }
  const next = { ...state };
  delete next.thinking_tokens;
  return next;
};

const apply_body = <T extends TranscriptState>(state: T, event: Event): T => {
  switch (event.type) {
    case "text":
      return event.delta ? { ...state, retry: null, steps: append_text(close_reasoning(state.steps, event.at), event) } : state;
    case "reasoning":
      return event.delta ? { ...state, retry: null, steps: append_reasoning(state.steps, event) } : state;
    case "thinking_tokens":
      return state.steps.some(open_reasoning) ? state : { ...state, retry: null, thinking_tokens: event.tokens };
    case "reasoning_status":
      return event.text ? { ...state, steps: set_reasoning_status(state.steps, event) } : state;
    case "reasoning_to_text":
      return { ...state, steps: reasoning_to_text(state.steps, event.round) };
    case "reasoning_details":
      return {
        ...state,
        reasoning_details: [...state.reasoning_details.filter((entry) => entry.round !== event.round), { round: event.round, details: event.details }],
      };
    case "retry":
      return {
        ...state,
        steps: drop_attempt(state.steps, event.round),
        retry: { attempt: event.attempt, max: event.max, reason: event.reason, until: event.at + event.wait_ms },
      };
    case "response_cut":
      return {
        ...state,
        retry: null,
        steps: close_reasoning(state.steps, event.at).filter((step) => !(step.kind === "tool" && step.round === event.round && step.status === "drafting")),
      };
    case "tool_draft": {
      const match = (step: ToolStep) => step.round === event.round && step.index === event.index;
      const steps = close_reasoning(state.steps, event.at);
      const base = has_tool(steps, match) ? steps : [...steps, empty_tool(event.round, event.index)];
      return {
        ...state,
        retry: null,
        steps: update_tool(base, match, (step) => ({
          ...step,
          name: event.name || step.name,
          progress: draft_progress(step.progress, event),
        })),
      };
    }
    case "tool_call": {
      const match = (step: ToolStep) => step.round === event.round && step.index === event.index;
      const steps = close_reasoning(state.steps, event.at);
      const base = has_tool(steps, match) ? steps : [...steps, empty_tool(event.round, event.index)];
      return {
        ...state,
        retry: null,
        steps: update_tool(base, match, (step) => ({
          ...step,
          call_id: event.call_id,
          name: event.name,
          args: event.args,
          ...(event.arguments === undefined ? {} : { arguments: event.arguments }),
          status: "queued",
          progress: null,
        })),
      };
    }
    case "tool_start":
      return {
        ...state,
        steps: update_tool(
          state.steps,
          (step) => step.call_id === event.call_id,
          (step) => ({ ...step, status: "running", approval: null, started_at: step.started_at ?? event.at }),
        ),
      };
    case "tool_progress":
      return {
        ...state,
        steps: update_tool(state.steps, (step) => step.call_id === event.call_id, (step) => ({ ...step, progress: event.progress })),
      };
    case "tool_approval":
      return {
        ...state,
        steps: update_tool(
          state.steps,
          (step) => step.call_id === event.call_id,
          (step) => ({ ...step, status: "awaiting_approval", approval: event.request, progress: null }),
        ),
      };
    case "tool_decision":
      return {
        ...state,
        steps: update_tool(state.steps, (step) => step.call_id === event.call_id, (step) => ({
          ...step,
          decisions: [...(step.decisions ?? []).filter((entry) => entry.id !== event.decision.id), event.decision],
        })),
      };
    case "tool_review":
      return {
        ...state,
        steps: update_tool(state.steps, (step) => step.call_id === event.call_id, (step) => ({
          ...step,
          reviews: [...(step.reviews ?? []).filter((entry) => entry.id !== event.review.id), event.review],
        })),
      };
    case "tool_end":
      return {
        ...state,
        steps: update_tool(
          state.steps,
          (step) => step.call_id === event.call_id,
          (step) => ({
            ...step,
            status: event.status,
            view: event.view,
            error: event.error,
            result_text: event.result_text,
            ...(event.failure ? { failure: event.failure } : {}),
            ...(event.images?.length ? { images: event.images } : {}),
            ...(event.audio?.length ? { audio: event.audio } : {}),
            ...(event.hooks?.length ? { hooks: event.hooks } : {}),
            approval: null,
            progress: null,
            ended_at: event.at,
          }),
        ),
      };
    case "steer":
      return {
        ...state,
        steps: [
          ...close_reasoning(state.steps, event.at),
          {
            id: `steer:${event.seq}`,
            round: event.round,
            kind: "steer",
            text: event.text,
            ...(event.pushed_at !== undefined ? { at: event.pushed_at } : {}),
            ...(event.steer_id ? { steer_id: event.steer_id } : {}),
            ...(event.attachments?.length ? { attachments: event.attachments } : {}),
            ...(event.assistant_reference ? { assistant_reference: event.assistant_reference } : {}),
          },
        ],
      };
    case "notice":
      return {
        ...state,
        steps: [
          ...close_reasoning(state.steps, event.at),
          { id: `notice:${event.seq}`, round: event.round, kind: "notice", notice: event.notice, text: event.text },
        ],
      };
    case "compaction": {
      const id = `compaction:${event.round}`;
      const before = state.steps.find((entry) => entry.id === id);
      const started_at = (before?.kind === "compaction" ? before.started_at : undefined) ?? (event.status === "running" ? event.at : undefined);
      const step: Step = {
        id,
        round: event.round,
        kind: "compaction",
        status: event.status,
        source: event.source,
        ...(started_at === undefined ? {} : { started_at }),
        ...(event.attempt === undefined ? {} : { attempt: event.attempt, attempts: event.attempts }),
        ...(event.error ? { error: event.error } : {}),
        ...(event.wait_ms === undefined ? {} : { retry_at: event.at + event.wait_ms }),
      };
      const steps = close_reasoning(state.steps, event.at);
      return { ...state, retry: null, steps: before ? steps.map((entry) => (entry.id === id ? step : entry)) : [...steps, step] };
    }
    case "context":
      return { ...state, context: event.usage };
    case "usage":
      return { ...state, usage: add_usage(state.usage, event) };
    case "end":
      return {
        ...state,
        status: event.status,
        error: event.error,
        retry: null,
        ended_at: new Date(event.at).toISOString(),
        steps: settle_steps(state.steps, event.at),
        ...(event.quiet ? { quiet: true as const } : {}),
      };
  }
  return state;
};

export const apply_event = <T extends TranscriptState>(state: T, event: Event): T => {
  if (event.seq <= state.last_seq) {
    return state;
  }
  const before = ends_thinking(event) ? without_thinking(state) : state;
  return { ...apply_body(before, event), last_seq: event.seq };
};

export const apply_events = <T extends TranscriptState>(state: T, events: Event[]): T =>
  events.reduce((current, event) => apply_event(current, event), state);
