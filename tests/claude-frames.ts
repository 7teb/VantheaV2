import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";

const sdk = (value: unknown): SDKMessage => value as SDKMessage;

const usage = (over: Record<string, number | null> = {}) => ({ input_tokens: 100, output_tokens: 1, cache_read_input_tokens: 20, cache_creation_input_tokens: 5, ...over });

export const init = (session_id = "sess-1", api_key_source = "none") =>
  sdk({ type: "system", subtype: "init", session_id, apiKeySource: api_key_source, claude_code_version: "2.1.354", cwd: "C:/project", tools: ["mcp__vantheax__read"], mcp_servers: [], model: "claude-opus-5-5", permissionMode: "default", slash_commands: [], output_style: "default", skills: [], plugins: [], uuid: "u-init" });

export const start = (id: string, over: Record<string, number | null> = {}, uuids?: string[]) =>
  sdk({ type: "stream_event", parent_tool_use_id: null, uuid: `u-start-${id}`, session_id: "sess-1", event: { type: "message_start", message: { id, model: "claude-opus-5-5", content: [], usage: usage(over) } }, ...(uuids ? { user_message_uuids: uuids, user_message_uuid: uuids.at(-1) } : {}) });

const event = (value: unknown) => sdk({ type: "stream_event", parent_tool_use_id: null, uuid: "u-event", session_id: "sess-1", event: value });

export const text_block = (index: number) => event({ type: "content_block_start", index, content_block: { type: "text", text: "" } });

export const thinking_block = (index: number) => event({ type: "content_block_start", index, content_block: { type: "thinking", thinking: "", signature: "" } });

export const tool_block = (index: number, id: string, name: string) => event({ type: "content_block_start", index, content_block: { type: "tool_use", id, name: `mcp__vantheax__${name}`, input: {} } });

export const raw_tool_block = (index: number, id: string, name: string) => event({ type: "content_block_start", index, content_block: { type: "tool_use", id, name, input: {} } });

export const text_delta = (index: number, text: string) => event({ type: "content_block_delta", index, delta: { type: "text_delta", text } });

export const thinking_delta = (index: number, thinking: string) => event({ type: "content_block_delta", index, delta: { type: "thinking_delta", thinking } });

export const json_delta = (index: number, partial_json: string) => event({ type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json } });

export const block_stop = (index: number) => event({ type: "content_block_stop", index });

export const delta = (stop_reason: string | null, over: Record<string, number | null | { thinking_tokens: number }> = { output_tokens: 40 }) =>
  event({ type: "message_delta", delta: { stop_reason, stop_sequence: null }, usage: { input_tokens: null, cache_read_input_tokens: null, cache_creation_input_tokens: null, output_tokens: 40, ...over } });

export const stop = () => event({ type: "message_stop" });

export type Content = { type: "text"; text: string } | { type: "thinking"; thinking: string } | { type: "tool_use"; id: string; name: string; input: unknown };

export const assistant = (id: string, content: Content[], over: Record<string, unknown> = {}) =>
  sdk({ type: "assistant", parent_tool_use_id: null, uuid: over.uuid ?? `u-${id}-${content.length}`, session_id: "sess-1", message: { id, model: "claude-opus-5-5", role: "assistant", content, stop_reason: null, usage: usage() }, ...over });

export const synthetic = (text: string, error: string) =>
  sdk({ type: "assistant", parent_tool_use_id: null, uuid: "u-synthetic", session_id: "sess-1", error, message: { id: "msg-synthetic", model: "<synthetic>", role: "assistant", content: [{ type: "text", text }], stop_reason: null, usage: usage() } });

export const tool_use = (id: string, name: string, input: unknown): Content => ({ type: "tool_use", id, name: `mcp__vantheax__${name}`, input });

export const tool_result = (tool_use_id: string, text: string) =>
  sdk({ type: "user", parent_tool_use_id: null, uuid: `u-result-${tool_use_id}`, session_id: "sess-1", message: { role: "user", content: [{ type: "tool_result", tool_use_id, content: text, is_error: true }] } });

export const result = (over: Record<string, unknown> = {}) =>
  sdk({ type: "result", subtype: "success", is_error: false, result: "done", stop_reason: "end_turn", num_turns: 1, duration_ms: 1, duration_api_ms: 1, total_cost_usd: 1.5, usage: usage(), modelUsage: {}, permission_denials: [], uuid: "u-result", session_id: "sess-1", ...over });

export const error_result = (over: Record<string, unknown> = {}) =>
  sdk({ type: "result", subtype: "error_during_execution", is_error: true, stop_reason: null, num_turns: 1, duration_ms: 1, duration_api_ms: 1, total_cost_usd: 0, usage: usage(), modelUsage: {}, permission_denials: [], errors: [], uuid: "u-error", session_id: "sess-1", ...over });

export const system = (subtype: string, over: Record<string, unknown> = {}) => sdk({ type: "system", subtype, uuid: `u-${subtype}`, session_id: "sess-1", ...over });

export const lifecycle = (command_uuid: string, state: "queued" | "started" | "completed" | "cancelled") =>
  sdk({ type: "command_lifecycle", command_uuid, state, uuid: `u-life-${state}-${command_uuid}`, session_id: "sess-1" });

export const rate_limit = (info: Record<string, unknown>) => sdk({ type: "rate_limit_event", rate_limit_info: info, uuid: "u-limit", session_id: "sess-1" });

export const text_response = (id: string, text: string, stop_reason = "end_turn"): SDKMessage[] => [start(id), text_block(0), text_delta(0, text), assistant(id, [{ type: "text", text }]), block_stop(0), delta(stop_reason), stop()];

export type PlannedCall = { id: string; name: string; input: Record<string, unknown> };

export const tool_response = (id: string, calls: PlannedCall[], text = ""): SDKMessage[] => [
  start(id),
  ...(text ? [text_block(0), text_delta(0, text), assistant(id, [{ type: "text", text }]), block_stop(0)] : []),
  ...calls.flatMap((call, at) => {
    const index = at + (text ? 1 : 0);
    return [tool_block(index, call.id, call.name), json_delta(index, JSON.stringify(call.input)), assistant(id, [tool_use(call.id, call.name, call.input)], { uuid: `u-${id}-tool-${at}` }), block_stop(index)];
  }),
  delta("tool_use"),
  stop(),
];
