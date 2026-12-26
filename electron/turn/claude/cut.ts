import type { SDKResultMessage } from "@anthropic-ai/claude-agent-sdk";
import { cut_text } from "../interrupt.ts";
import type { TurnSession } from "../session.ts";
import type { CallRegistry } from "./calls.ts";
import type { CompactionTracker } from "./compaction.ts";
import type { Feeder } from "./input.ts";
import type { Rounds } from "./rounds.ts";

export type Cuts = {
  check: () => void;
  stops: (round: number) => boolean;
  delivered: () => Promise<void> | null;
  settling: <T>(work: () => Promise<T>) => Promise<T>;
  ended_response: (result: SDKResultMessage) => boolean;
};

type CutDeps = {
  session: TurnSession;
  rounds: Rounds;
  calls: CallRegistry;
  feeder: Feeder;
  compaction: CompactionTracker;
  closing: () => boolean;
  executing: () => number;
  quiet: () => Promise<void>;
  fail: (error: unknown) => void;
};

const aborted_reasons: ReadonlySet<unknown> = new Set(["aborted_streaming", "aborted_tools"]);

export const is_aborted_result = (result: SDKResultMessage): boolean => aborted_reasons.has(result.terminal_reason);

export const create_cuts = (deps: CutDeps): Cuts => {
  const { session, rounds, calls, feeder, compaction } = deps;
  let cut_round = -1;
  let running: Promise<void> | null = null;
  let stopped_responses = 0;
  let result_open = false;

  const due = () => session.interrupts?.signal().aborted === true;

  const perform = async () => {
    const round = rounds.number();
    cut_round = round;
    const between_tools = deps.executing() > 0 && !calls.is_streaming();
    await deps.quiet();
    await feeder.serial(async () => {
      if (deps.closing() || !due()) {
        return;
      }
      if (!between_tools) {
        stopped_responses += 1;
        rounds.cut();
        calls.streaming(false);
      }
      const states = calls.cut_calls(round);
      const note = { role: "user" as const, content: cut_text({ response: !between_tools, calls: states }, session.profile === "lead") };
      await feeder.deliver(round + 1, [note], between_tools ? "next" : "now");
    });
  };

  return {
    check: () => {
      if (!due() || running || result_open || compaction.running() || deps.closing()) {
        return;
      }
      running = perform()
        .catch(deps.fail)
        .finally(() => {
          running = null;
        });
    },
    stops: (round) => round <= cut_round,
    delivered: () => running,
    settling: async (work) => {
      result_open = true;
      try {
        return await work();
      } finally {
        result_open = false;
      }
    },
    ended_response: (result) => {
      if (!is_aborted_result(result) || stopped_responses === 0) {
        return false;
      }
      stopped_responses -= 1;
      return true;
    },
  };
};
