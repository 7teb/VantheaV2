import type { EffortLevel, SDKMessage, SDKResultMessage } from "@anthropic-ai/claude-agent-sdk";
import { limit_error, stops_on_limit } from "../turn/claude/errors.ts";
import { claude_runtime } from "./runtime.ts";

export type ClaudeCompleteRequest = { model: string; cwd: string; system: string; prompt: string; schema: Record<string, unknown>; effort: EffortLevel };

export type ClaudeCompleteUsage = { input_tokens: number; output_tokens: number; cache_read_tokens: number; cache_write_tokens: number; reasoning_tokens?: number };

export type ClaudeCompleteResult = { text: string; usage: ClaudeCompleteUsage };

const synthetic_model = "<synthetic>";

const assistant_text = (message: Extract<SDKMessage, { type: "assistant" }>): string =>
  message.message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");

const usage_of = (result: SDKResultMessage): ClaudeCompleteUsage => ({
  input_tokens: result.usage.input_tokens,
  output_tokens: result.usage.output_tokens,
  cache_read_tokens: result.usage.cache_read_input_tokens,
  cache_write_tokens: result.usage.cache_creation_input_tokens,
  ...(result.usage.output_tokens_details ? { reasoning_tokens: result.usage.output_tokens_details.thinking_tokens } : {}),
});

const result_of = (result: SDKResultMessage, model: string, notice: string): ClaudeCompleteResult => {
  if (result.subtype !== "success") {
    throw new Error(`Claude Code answered the ${model} request with ${result.subtype}: ${[...result.errors, notice].filter(Boolean).join("; ") || "no detail"}`);
  }
  if (result.is_error || result.structured_output === undefined) {
    throw new Error(`Claude Code returned no structured output for the ${model} request: ${notice || result.result || "no detail"}`);
  }
  return { text: JSON.stringify(result.structured_output), usage: usage_of(result) };
};

export const claude_complete = async (request: ClaudeCompleteRequest, signal: AbortSignal): Promise<ClaudeCompleteResult> => {
  signal.throwIfAborted();
  const query = claude_runtime().open({
    prompt: request.prompt,
    options: {
      cwd: request.cwd,
      model: request.model,
      effort: request.effort,
      thinking: { type: "adaptive" },
      systemPrompt: { type: "custom", prompt: request.system, snapshot: false },
      tools: [],
      mcpServers: {},
      strictMcpConfig: true,
      settingSources: [],
      settings: { autoMemoryEnabled: false, autoContinueAtUsageLimit: false, includeGitInstructions: false, promptSuggestionEnabled: false },
      permissionMode: "default",
      canUseTool: async (_name, input) => ({ behavior: "allow", updatedInput: input }),
      persistSession: false,
      outputFormat: { type: "json_schema", schema: request.schema },
      env: { ENABLE_TOOL_SEARCH: "false" },
    },
  });
  const stop = () => query.close();
  signal.addEventListener("abort", stop, { once: true });
  let notice = "";
  try {
    for await (const message of query) {
      if (message.type === "assistant" && message.message.model === synthetic_model) {
        notice = assistant_text(message) || notice;
      }
      if (message.type === "rate_limit_event" && stops_on_limit(message.rate_limit_info)) {
        throw limit_error("", message.rate_limit_info);
      }
      if (message.type === "result") {
        return result_of(message, request.model, notice);
      }
    }
    signal.throwIfAborted();
    throw new Error(`Claude Code ended the ${request.model} request without a result${notice ? `: ${notice}` : ""}${query.stderr_tail() ? `; stderr: ${query.stderr_tail()}` : ""}`);
  } finally {
    signal.removeEventListener("abort", stop);
    query.close();
  }
};
