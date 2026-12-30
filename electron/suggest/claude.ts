import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { claude_runtime, type ClaudeSessionSource } from "../claude/runtime.ts";
import type { ApiMessage } from "../model/types.ts";
import { listing_server } from "../turn/claude/bridge.ts";
import { limit_error, stops_on_limit } from "../turn/claude/errors.ts";
import { claude_effort, claude_options, managed_mcp_path } from "../turn/claude/options.ts";
import { round_profile } from "../turn/round.ts";
import type { TurnSession } from "../turn/session.ts";

const refusal = "This request is answered without tools.";

export const ask_in_claude_fork = async (session: TurnSession, api_messages: ApiMessage[], source: ClaudeSessionSource, text: string, signal: AbortSignal): Promise<string> => {
  signal.throwIfAborted();
  const [system] = api_messages;
  const finished = new AbortController();
  const prompt = async function* (): AsyncGenerator<SDKUserMessage, void> {
    yield { type: "user", message: { role: "user", content: [{ type: "text", text }] }, parent_tool_use_id: null };
    await once(finished.signal, "abort");
  };
  const options = claude_options({
    session,
    system: system?.role === "system" ? system.content : "",
    effort: claude_effort(session),
    resume: null,
    fork: source,
    session_id: randomUUID(),
    title: "",
    server: listing_server(session.resolve_tools(round_profile(session)), refusal),
    permit: async () => ({ behavior: "deny", message: refusal }),
    post_compact: async () => ({}),
    managed_mcp: existsSync(managed_mcp_path),
  });
  const query = claude_runtime().open({ prompt: prompt(), options: { ...options, persistSession: false, includePartialMessages: false, maxTurns: 1 } });
  const stop = () => query.close();
  signal.addEventListener("abort", stop, { once: true });
  try {
    for await (const message of query) {
      if (message.type === "rate_limit_event" && stops_on_limit(message.rate_limit_info)) {
        throw limit_error("", message.rate_limit_info);
      }
      if (message.type !== "result") {
        continue;
      }
      if (message.subtype === "error_max_turns") {
        return "";
      }
      if (message.subtype !== "success" || message.is_error) {
        throw new Error(`Claude Code answered with ${message.subtype}: ${message.subtype === "success" ? message.result : message.errors.join("; ")}`);
      }
      return message.result;
    }
    signal.throwIfAborted();
    throw new Error(`Claude Code ended without a result; stderr: ${query.stderr_tail()}`);
  } finally {
    signal.removeEventListener("abort", stop);
    finished.abort();
    query.close();
  }
};
