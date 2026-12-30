import type {
  SDKAssistantMessage,
  SDKMessage,
  SDKPartialAssistantMessage,
  SDKRateLimitInfo,
  SDKResultMessage,
  SDKSystemMessage,
  SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { create_draft_decoder } from "../../model/draft-decoder.ts";
import { is_record } from "../../storage/coerce.ts";
import type { CompactionError } from "../../../shared/chat.ts";
import type { TurnSession } from "../session.ts";
import type { CallRegistry } from "./calls.ts";
import { is_aborted_result } from "./cut.ts";
import type { CompactionTracker } from "./compaction.ts";
import { retry_kind, stops_on_limit, type ClaudeFacts } from "./errors.ts";
import type { InputChannel } from "./input.ts";
import { bare_name, silent_tools } from "./names.ts";
import { create_responses, type Response } from "./responses.ts";
import type { Round, Rounds } from "./rounds.ts";

export type MapAction =
  | { kind: "none" }
  | { kind: "init"; message: SDKSystemMessage }
  | { kind: "limit"; info: SDKRateLimitInfo }
  | { kind: "compacted" }
  | { kind: "compact_failed"; error: CompactionError }
  | { kind: "result"; result: SDKResultMessage };

type StreamMapDeps = {
  session: TurnSession;
  rounds: Rounds;
  calls: CallRegistry;
  input: InputChannel;
  compaction: CompactionTracker;
};

export type StreamMap = { feed: (message: SDKMessage) => MapAction; facts: () => ClaudeFacts };

type StreamEvent = SDKPartialAssistantMessage["event"];

type AssistantBlock = SDKAssistantMessage["message"]["content"][number];

type ToolUseBlock = Extract<AssistantBlock, { type: "tool_use" }>;

type ToolResultContent = Extract<Exclude<SDKUserMessage["message"]["content"], string>[number], { type: "tool_result" }>["content"];

const synthetic_model = "<synthetic>";

const none: MapAction = { kind: "none" };

const block_text = (content: AssistantBlock[]): string => content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");

const tool_result_text = (content: ToolResultContent): string => {
  if (typeof content === "string") {
    return content;
  }
  return (content ?? []).flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");
};

const uuids_of = (message: { user_message_uuids?: string[]; user_message_uuid?: string }): string[] =>
  message.user_message_uuids ?? (message.user_message_uuid ? [message.user_message_uuid] : []);

const consumed_states: ReadonlySet<unknown> = new Set(["started", "completed"]);

type CommandLifecycle = { command_uuid: string; state: unknown };

const command_lifecycle = (message: unknown): CommandLifecycle | null =>
  is_record(message) && message.type === "command_lifecycle" && typeof message.command_uuid === "string" ? { command_uuid: message.command_uuid, state: message.state } : null;

export const create_stream_map = (deps: StreamMapDeps): StreamMap => {
  const { session, rounds, calls, input, compaction } = deps;
  const responses = create_responses(session, rounds);
  const facts: ClaudeFacts = { assistant_error: null, assistant_text: "", limit: null };
  const unhandled = new Set<string>();
  let streaming: Response | null = null;

  const start_tool = (round: Round, id: string, name: string): number => {
    const position = round.next_tool;
    round.next_tool += 1;
    round.tools.set(position, { call: { index: position, id, name, arguments: "" }, decoder: create_draft_decoder(name) });
    calls.start(id, name, round.number, position);
    return position;
  };

  const block_start = (response: Response, event: Extract<StreamEvent, { type: "content_block_start" }>) => {
    const block = event.content_block;
    if (block.type === "text" || block.type === "thinking") {
      response.blocks.set(event.index, responses.open_text(response, block.type));
      return;
    }
    if (block.type === "tool_use") {
      const name = bare_name(block.name);
      response.blocks.set(event.index, silent_tools.has(name) ? { kind: "other" } : { kind: "tool", position: start_tool(response.round, block.id, name) });
      return;
    }
    response.blocks.set(event.index, { kind: block.type === "redacted_thinking" ? "redacted" : "other" });
  };

  const block_delta = (response: Response, event: Extract<StreamEvent, { type: "content_block_delta" }>) => {
    const block = response.blocks.get(event.index);
    const round = response.round;
    const delta = event.delta;
    if (delta.type === "text_delta" && block?.kind === "text") {
      round.drafts.flush(true);
      responses.append(response, block, delta.text);
      return;
    }
    if (delta.type === "thinking_delta" && block?.kind === "thinking") {
      round.drafts.flush(true);
      responses.append(response, block, delta.thinking);
      return;
    }
    if (delta.type === "input_json_delta" && block?.kind === "tool") {
      const draft = round.tools.get(block.position);
      if (draft) {
        draft.call.arguments += delta.partial_json;
        draft.decoder?.feed(delta.partial_json);
        round.drafts.note([block.position]);
      }
    }
  };

  const on_stream = (message: SDKPartialAssistantMessage) => {
    if (message.parent_tool_use_id !== null) {
      return;
    }
    input.acknowledge(uuids_of(message));
    const event = message.event;
    if (event.type === "message_start") {
      calls.streaming(true);
      streaming = responses.enter(event.message.id, event.message.usage);
      return;
    }
    if (!streaming || streaming.round.cut) {
      return;
    }
    if (event.type === "content_block_start") {
      block_start(streaming, event);
    } else if (event.type === "content_block_delta") {
      block_delta(streaming, event);
    } else if (event.type === "message_delta") {
      rounds.usage(event.usage);
      if (event.delta.stop_reason) {
        if (event.usage.output_tokens_details?.thinking_tokens === 0) {
          responses.show_lone_note(streaming);
        }
        rounds.complete(event.delta.stop_reason);
        calls.streaming(false);
      }
    } else if (event.type === "message_stop") {
      calls.streaming(false);
      rounds.stop();
      return;
    }
    streaming.round.drafts.flush(false);
  };

  const announce_tool = (response: Response, block: ToolUseBlock) => {
    const name = bare_name(block.name);
    if (silent_tools.has(name)) {
      return;
    }
    if (!calls.known(block.id)) {
      start_tool(response.round, block.id, name);
    }
    calls.announce(block.id, is_record(block.input) ? block.input : {});
  };

  const on_assistant = (message: SDKAssistantMessage) => {
    if (message.parent_tool_use_id !== null) {
      return;
    }
    input.acknowledge(uuids_of(message));
    if (message.error) {
      facts.assistant_error = message.error;
    }
    const superseded = message.supersedes ?? [];
    if (message.message.model === synthetic_model) {
      responses.supersede(superseded);
      facts.assistant_text = block_text(message.message.content) || facts.assistant_text;
      return;
    }
    const aborted = message.aborted === true;
    const known = responses.find(message.message.id);
    const response = known && !(aborted && known.gone) ? known : responses.enter(message.message.id, null);
    responses.supersede(superseded);
    if (response.round.cut) {
      return;
    }
    responses.name(message.uuid, response);
    for (const block of message.message.content) {
      if (block.type === "text") {
        responses.complete_text(response, "text", block.text, aborted);
      } else if (block.type === "thinking") {
        responses.complete_text(response, "thinking", block.thinking, aborted);
      } else if (block.type === "tool_use") {
        announce_tool(response, block);
      }
    }
  };

  const on_user = (message: Extract<SDKMessage, { type: "user" }>) => {
    const content = message.message.content;
    if (message.parent_tool_use_id !== null || typeof content === "string") {
      return;
    }
    for (const block of content) {
      if (block.type === "tool_result") {
        calls.close(block.tool_use_id, "failed", tool_result_text(block.content) || "Claude Code answered this call without running the tool.");
      }
    }
  };

  const on_limit = (info: SDKRateLimitInfo): MapAction => {
    facts.limit = info;
    return stops_on_limit(info) ? { kind: "limit", info } : none;
  };

  const on_thinking_tokens = (tokens: number) => {
    const round = rounds.current();
    if (round && !round.completed) {
      session.emit({ type: "thinking_tokens", round: round.number, tokens });
    }
  };

  const log_unhandled = (message: SDKMessage) => {
    const name = "subtype" in message ? `${message.type}/${String(message.subtype)}` : message.type;
    if (unhandled.has(name)) {
      return;
    }
    unhandled.add(name);
    console.info(`[claude] chat ${session.chat_id} ignores Claude Code messages of type ${name}`);
  };

  const feed = (message: SDKMessage): MapAction => {
    const lifecycle = command_lifecycle(message);
    if (lifecycle) {
      if (consumed_states.has(lifecycle.state)) {
        input.acknowledge([lifecycle.command_uuid]);
      }
      return none;
    }
    switch (message.type) {
      case "stream_event":
        on_stream(message);
        return none;
      case "assistant":
        on_assistant(message);
        return none;
      case "user":
        on_user(message);
        return none;
      case "rate_limit_event":
        return on_limit(message.rate_limit_info);
      case "result":
        calls.streaming(false);
        if (is_aborted_result(message)) {
          rounds.cut();
        }
        rounds.flush();
        input.acknowledge(uuids_of(message));
        return { kind: "result", result: message };
    }
    if (message.type === "system") {
      if (message.subtype === "init") {
        return { kind: "init", message };
      }
      if (message.subtype === "status") {
        const failed = compaction.status(message);
        return failed ? { kind: "compact_failed", error: failed } : none;
      }
      if (message.subtype === "compact_boundary") {
        compaction.boundary(message);
        return { kind: "compacted" };
      }
      if (message.subtype === "api_retry") {
        responses.request_retried(message.attempt, message.max_retries, retry_kind(message.error), message.retry_delay_ms);
        return none;
      }
      if (message.subtype === "thinking_tokens") {
        on_thinking_tokens(message.estimated_tokens);
        return none;
      }
      if (message.subtype === "permission_denied") {
        calls.close(message.tool_use_id, "denied", message.message);
        return none;
      }
    }
    log_unhandled(message);
    return none;
  };

  return { feed, facts: () => facts };
};
