import { message_copy } from "../agents/fork.ts";
import { budget_for_estimate, sent_estimate } from "../context/calibration.ts";
import type { ApiMessage, RoundRequest } from "../model/types.ts";
import { fit_request, round_profile } from "../turn/round.ts";
import type { TurnSession } from "../turn/session.ts";

const silent = { on_text: () => undefined, on_reasoning: () => undefined, on_tool_draft: () => undefined, on_retry: () => undefined };

export const ask_in_round = async (session: TurnSession, api_messages: ApiMessage[], text: string, signal: AbortSignal): Promise<string> => {
  const request: RoundRequest = {
    model: session.model,
    effort: session.effort,
    messages: [...api_messages.map(message_copy), { role: "user", content: text }],
    tools: session.resolve_tools(round_profile(session)).map((tool) => tool.spec),
    ...(session.cache_key ? { cache_key: session.cache_key } : {}),
  };
  await fit_request(request);
  request.max_tokens = budget_for_estimate(sent_estimate(request.messages, request.tools, session.model), session.model, session.stored_context?.calibration ?? null);
  const result = await session.stream(request, silent, signal);
  return result.status === "cancelled" || result.tool_calls.length || result.finish_reason === "length" ? "" : result.content;
};
