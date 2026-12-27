import type { ContextUsage } from "../../../shared/chat.ts";

export type ContextPart = "messages" | "tools" | "system" | "used" | "free";

export type ContextRow = { part: ContextPart; tokens: number };

export const context_rows = (usage: ContextUsage): ContextRow[] => [
  ...(usage.parts
    ? [
        { part: "messages" as const, tokens: usage.parts.messages },
        { part: "tools" as const, tokens: usage.parts.tools },
        { part: "system" as const, tokens: usage.parts.system },
      ]
    : [{ part: "used" as const, tokens: usage.used }]),
  { part: "free", tokens: Math.max(0, usage.limit - usage.used) },
];

export const share_text = (tokens: number, limit: number): string => {
  const percent = limit > 0 ? (tokens / limit) * 100 : 0;
  return `${percent > 0 && percent < 10 ? percent.toFixed(1) : Math.round(percent)}%`;
};
