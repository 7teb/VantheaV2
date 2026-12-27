import { cap_text } from "../context/estimate.ts";
import type { TurnSession } from "./session.ts";

export type Interrupts = {
  signal: () => AbortSignal;
  request: () => void;
  taken: () => void;
  on_request: (listener: () => void) => () => void;
};

export type CutState = "completed" | "interrupted" | "not_started";

export type CutCall = { name: string; args: Record<string, unknown> | null; state: CutState };

export type Cut = { response: boolean; calls: CutCall[] };

const label_chars = 160;

const tail_tokens = 1000;

export const create_interrupts = (): Interrupts => {
  const listeners = new Set<() => void>();
  let current = new AbortController();
  return {
    signal: () => current.signal,
    request: () => {
      current.abort(new Error("the running step was interrupted by a message"));
      for (const listener of [...listeners]) {
        listener();
      }
    },
    taken: () => {
      if (current.signal.aborted) {
        current = new AbortController();
      }
    },
    on_request: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
};

export const with_signal = (session: TurnSession, signals: AbortSignal[]): TurnSession =>
  Object.create(session, { signal: { value: AbortSignal.any([session.signal, ...signals]) } });

export const interruptible = (session: TurnSession): TurnSession => (session.interrupts ? with_signal(session, [session.interrupts.signal()]) : session);

export const interrupted_text = (tail: string, cause: "message" | "run" = "message"): string => {
  const reason = cause === "run" ? "the run stopped while this call was running" : "a message for you stopped this call while it was running";
  return [
    `[interrupted: ${reason}. Part of its work may already be done, so check the current state before you rely on it or run it again.]`,
    ...(tail.trim() ? [`Last output before it stopped:\n${cap_text(tail, tail_tokens)}`] : []),
  ].join("\n");
};

export const not_started_text = "[not started: a message for you interrupted this step before the call ran. It did nothing.]";

const label = ({ name, args }: CutCall): string => {
  const text = JSON.stringify(args ?? {});
  return `- ${name} ${text.length > label_chars ? `${text.slice(0, label_chars)}…` : text}`;
};

const headings: Record<CutState, string> = {
  completed: "Completed, their results stand:",
  interrupted: "Stopped while running, may be half done:",
  not_started: "Never started:",
};

const states: readonly CutState[] = ["completed", "interrupted", "not_started"];

export const cut_text = (cut: Cut, lead: boolean): string => {
  const listed = states.flatMap((state) => {
    const calls = cut.calls.filter((call) => call.state === state);
    return calls.length ? [headings[state], ...calls.map(label)] : [];
  });
  return [
    "[Internal app event, not a user message. You were interrupted so that you read the next message now.",
    ...(cut.response ? ["The response you were working on was cut off: its unfinished reasoning is gone, and tool calls you had not finished writing did not run."] : []),
    ...(listed.length ? ["Your tool calls of that step:", ...listed] : []),
    ...(lead ? ["Your team was not interrupted and keeps working."] : []),
    "Everything before that step still holds. Follow the message and continue your task with it.]",
  ].join("\n");
};
