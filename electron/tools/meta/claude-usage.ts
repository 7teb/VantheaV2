import type { ClaudeLimit, ClaudePlanUsage } from "../../../shared/claude.ts";
import { read_claude_usage } from "../../claude/usage.ts";
import { guarded } from "../fs/common.ts";
import { define_tool } from "../types.ts";
import { local_iso } from "./index.ts";

const plan_only =
  "These numbers cover only the user's Claude plan. They do not apply to GPT models, to the ChatGPT plan or to any model billed at API prices through OpenRouter, and they say nothing about API prices.";

const limit_name = ({ window, model }: ClaudeLimit): string => {
  if (window === "five_hours") {
    return "5-hour limit";
  }
  return model === null ? "Weekly limit for all models" : `Weekly limit for ${model} only`;
};

const limit_line = (limit: ClaudeLimit): string =>
  `- ${limit_name(limit)}: ${limit.used}% used, ${limit.resets_at === null ? "no reset time reported" : `resets ${local_iso(new Date(limit.resets_at))}`}`;

export const usage_text = ({ subscription, limits }: ClaudePlanUsage, now: Date): string =>
  [`Claude plan usage${subscription ? ` (${subscription})` : ""} at ${local_iso(now)}:`, ...limits.map(limit_line), plan_only].join("\n");

export const claude_usage_tool = define_tool<Record<string, never>>({
  spec: {
    name: "claude_usage",
    description:
      "Read how much of the user's Claude plan is used right now: the 5-hour limit, the weekly limit and any weekly limit of a single Claude model, each with its percentage and reset time. The call uses none of the plan. It covers only the Claude plan: GPT models, the ChatGPT plan and models billed at API prices through OpenRouter are not affected by these limits, so never avoid or pick such a model because of them. Use it when the user asks about their Claude usage or limits, or before you start many sub-agents on Claude-plan models, so you can tell the user where the limits stand. The numbers are information for the user, never a reason to stop or shorten work on your own.",
    parameters: { type: "object", properties: {}, additionalProperties: false },
  },
  profiles: ["main", "plan", "explore", "worker"],
  concurrent: true,
  available: (settings) => settings.claude_billing === "claude",
  parse: () => ({}),
  run: (ctx) =>
    guarded(ctx, "claude_usage", async () => {
      const usage = await read_claude_usage(ctx.signal);
      return { status: "done", text: usage_text(usage, new Date()), view: { kind: "claude_usage", limits: usage.limits } };
    }),
});
