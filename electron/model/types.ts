import type { ModelEntry } from "../../shared/models.ts";
import type { AudioFormat } from "../media/audio.ts";
import type { JsonSchema, ToolSpec } from "../tools/types.ts";

export type ApiTextPart = { type: "text"; text: string; prompt_cache_breakpoint?: { mode: "explicit" } };

export type ApiImagePart = { type: "image_url"; image_url: { url: string; detail?: "auto" | "low" | "high" } };

export type ApiAudioPart = { type: "input_audio"; input_audio: { data: string; format: AudioFormat }; seconds: number | null; tokens: number };

export type ApiContentPart = ApiTextPart | ApiImagePart | ApiAudioPart;

export type ApiToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };

export type ApiSystemMessage = { role: "system"; content: string };

export type ApiUserMessage = { role: "user"; content: string | ApiContentPart[]; tool_images?: true; steer?: true; instruction?: true; compaction?: true };

export type ApiAssistantMessage = {
  role: "assistant";
  content: string | null;
  tool_calls?: ApiToolCall[];
  reasoning_details?: unknown[];
  reasoning?: string;
};

export type ApiToolMessage = { role: "tool"; tool_call_id: string; content: string };

export type ApiMessage = ApiSystemMessage | ApiUserMessage | ApiAssistantMessage | ApiToolMessage;

export type ApiTool = { type: "function"; function: { name: string; description: string; parameters: JsonSchema } };

export type RoundUsage = { prompt_tokens: number; completion_tokens: number; reasoning_tokens: number; cached_tokens: number; cache_write_tokens: number };

export type RoundToolCall = { index: number; id: string; name: string; arguments: string };

export type RoundRequest = { model: ModelEntry; effort: string; messages: ApiMessage[]; tools: ToolSpec[]; tool_choice?: "none"; max_tokens?: number; cache_key?: string };

export type ToolDraftUpdate = { lines: number | null; delta?: string; path?: string; old_text?: string };

export type RoundCallbacks = {
  on_text(delta: string): void;
  on_reasoning(delta: string): void;
  on_tool_draft(index: number, name: string, draft: ToolDraftUpdate): void;
  on_retry(attempt: number, max: number, reason: string, wait_ms: number): void;
};

export type RoundResult = {
  status: "completed" | "cancelled";
  content: string;
  reasoning: string;
  reasoning_details: unknown[];
  tool_calls: RoundToolCall[];
  finish_reason: string;
  usage: RoundUsage | null;
};

export const to_api_tools = (specs: ToolSpec[]): ApiTool[] =>
  specs.map((spec) => ({ type: "function", function: { name: spec.name, description: spec.description, parameters: spec.parameters } }));

const passback_placeholder = " ";

const reasoning_text = (reasoning: string | undefined, required: boolean): string => {
  if (reasoning) {
    return reasoning;
  }
  return required ? passback_placeholder : "";
};

const wire_message = (message: ApiMessage, keep_details: boolean, keep_text: boolean, reasoning_required: boolean): ApiMessage => {
  if (message.role === "user") {
    return { role: "user", content: message.content };
  }
  if (message.role !== "assistant") {
    return message;
  }
  const { tool_calls, reasoning_details, reasoning, ...rest } = message;
  const details = keep_details && reasoning_details?.length ? reasoning_details : null;
  const text = keep_text && !details ? reasoning_text(reasoning, reasoning_required) : "";
  return {
    ...rest,
    ...(tool_calls?.length ? { tool_calls } : {}),
    ...(details ? { reasoning_details: details } : {}),
    ...(text ? { reasoning: text } : {}),
  };
};

export const without_audio_facts = (message: ApiMessage): ApiMessage =>
  message.role === "user" && Array.isArray(message.content) && message.content.some((part) => part.type === "input_audio")
    ? { ...message, content: message.content.map((part) => (part.type === "input_audio" ? ({ type: part.type, input_audio: part.input_audio } as ApiAudioPart) : part)) }
    : message;

const empty_assistant = (message: ApiMessage) => message.role === "assistant" && !message.content && !message.tool_calls?.length;

export type SentMessage = { message: ApiMessage; current_turn: boolean };

export const sent_messages = (messages: ApiMessage[]): SentMessage[] => {
  const sent = messages.filter((message) => !empty_assistant(message));
  const last_user = sent.findLastIndex((message) => message.role === "user" && !message.tool_images && !message.steer && !message.compaction);
  return sent.map((message, index) => ({ message, current_turn: index > last_user }));
};

export type ReasoningReplay = Pick<ModelEntry, "reasoning_passback" | "reasoning_required">;

export const current_turn_reasoning: ReasoningReplay = { reasoning_passback: false };

export const wire_messages = (messages: ApiMessage[], replay: ReasoningReplay): ApiMessage[] =>
  sent_messages(messages).map(({ message, current_turn }) =>
    wire_message(message, replay.reasoning_passback || current_turn, current_turn || replay.reasoning_required === true, replay.reasoning_required === true && current_turn),
  );
