import os from "node:os";
import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import type { ClaudeLimit, ClaudePlanUsage } from "../../shared/claude.ts";
import { is_record } from "../storage/coerce.ts";
import { claude_runtime } from "./runtime.ts";

const limit_of = (value: unknown, window: ClaudeLimit["window"], model: string | null = null): ClaudeLimit[] => {
  if (!is_record(value) || typeof value.utilization !== "number" || !Number.isFinite(value.utilization)) {
    return [];
  }
  const resets_at = typeof value.resets_at === "string" && Number.isFinite(Date.parse(value.resets_at)) ? value.resets_at : null;
  return [{ window, model, used: Math.round(value.utilization), resets_at }];
};

const model_limits = (value: unknown): ClaudeLimit[] =>
  Array.isArray(value) ? value.flatMap((entry) => (is_record(entry) && typeof entry.display_name === "string" ? limit_of(entry, "week", entry.display_name) : [])) : [];

export const plan_usage = (raw: unknown): ClaudePlanUsage => {
  if (!is_record(raw) || typeof raw.rate_limits_available !== "boolean") {
    throw new Error("Claude Code answered the usage request in a format this version of the app does not know, so the Claude plan usage is unknown.");
  }
  if (!raw.rate_limits_available) {
    throw new Error("Claude Code is not signed in with a Claude subscription, so there is no plan usage to read. The user signs in under Settings > General > Claude Code login.");
  }
  const windows = raw.rate_limits;
  if (!is_record(windows)) {
    throw new Error("Claude Code could not load the plan usage from Anthropic right now.");
  }
  const scoped = model_limits(windows.model_scoped);
  const named = [...limit_of(windows.seven_day_opus, "week", "Opus"), ...limit_of(windows.seven_day_sonnet, "week", "Sonnet")];
  const limits = [
    ...limit_of(windows.five_hour, "five_hours"),
    ...limit_of(windows.seven_day, "week"),
    ...scoped,
    ...named.filter((limit) => !scoped.some((entry) => entry.model === limit.model)),
  ];
  if (!limits.length) {
    throw new Error("Claude Code reported no usage limit with a percentage, so the Claude plan usage is unknown.");
  }
  return { subscription: typeof raw.subscription_type === "string" ? raw.subscription_type : null, limits };
};

const silent_prompt = async function* (released: Promise<void>): AsyncGenerator<SDKUserMessage, void> {
  await released;
};

export const read_claude_usage = async (signal: AbortSignal): Promise<ClaudePlanUsage> => {
  signal.throwIfAborted();
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const query = claude_runtime().open({
    prompt: silent_prompt(released),
    options: { cwd: os.tmpdir(), tools: [], mcpServers: {}, strictMcpConfig: true, settingSources: [], persistSession: false },
  });
  let stop = () => {};
  const stopped = new Promise<never>((_resolve, reject) => {
    stop = () => reject(signal.reason);
  });
  signal.addEventListener("abort", stop, { once: true });
  const ended = query.exited.then((): never => {
    const detail = query.stderr_tail().trim();
    throw new Error(`Claude Code ended before it answered the usage request${detail ? `: ${detail}` : "."}`);
  });
  try {
    return plan_usage(await Promise.race([query.usage(), stopped, ended]));
  } finally {
    signal.removeEventListener("abort", stop);
    release();
    query.close();
  }
};
