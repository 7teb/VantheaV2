import type { ClaudeSessionSource } from "../claude/runtime.ts";
import type { ApiContentPart, ApiMessage } from "../model/types.ts";
import type { SentRequest, Tool, ToolSpec } from "../tools/types.ts";

export type Fork = { system: string; specs: ToolSpec[]; messages: ApiMessage[]; claude_session?: ClaudeSessionSource };

export type InheritedPrefix = { specs: ToolSpec[]; system: string };

export const open_call_text = "[no result: this call was still running when the conversation was copied for a new sub-agent]";

const copied_note =
  "[Internal app event, not a user message. You are a newly started sub-agent. Everything above this note is the conversation of the agent that deployed you, copied so that you know what it knows. Its role, its tasks and its conversation with the user are not yours. The tool calls above already ran and are a record of what happened, not work waiting for you. A call shown without a result or as interrupted was still running when the copy was made; never repeat it. Your own task is the message after this note.]";

const part_copy = (part: ApiContentPart): ApiContentPart => {
  if (part.type === "image_url") {
    return { ...part, image_url: { ...part.image_url } };
  }
  if (part.type === "input_audio") {
    return { ...part, input_audio: { ...part.input_audio } };
  }
  return structuredClone(part);
};

export const message_copy = (message: ApiMessage): ApiMessage => {
  if (message.role === "user" && Array.isArray(message.content)) {
    return { ...message, content: message.content.map(part_copy) };
  }
  if (message.role === "assistant") {
    return {
      ...message,
      ...(message.tool_calls ? { tool_calls: structuredClone(message.tool_calls) } : {}),
      ...(message.reasoning_details ? { reasoning_details: structuredClone(message.reasoning_details) } : {}),
    };
  }
  return { ...message };
};

const forked_message = (message: ApiMessage): ApiMessage => {
  const copy = message_copy(message);
  if (copy.role === "user") {
    delete copy.instruction;
    delete copy.steer;
  }
  return copy;
};

export const fork_of = (request: SentRequest): Fork => {
  const [first] = request.messages;
  return {
    system: first?.role === "system" ? first.content : "",
    specs: [...request.tools],
    messages: request.messages.slice(1).map(forked_message),
    ...(request.claude_session ? { claude_session: request.claude_session } : {}),
  };
};

export const fork_note = (inherited: { role: string; tools: string[] } | null): string =>
  inherited
    ? [
        copied_note,
        inherited.role,
        `Your tool list is the one of the agent that deployed you. Only these tools of it work for you: ${inherited.tools.join(", ")}. A call to any other tool fails.`,
      ].join("\n\n")
    : copied_note;

const refused = (spec: ToolSpec, refusal: (name: string) => string): Tool => ({
  spec,
  profiles: [],
  concurrent: true,
  available: () => true,
  execute: async () => ({ status: "failed", text: refusal(spec.name), view: null }),
});

export const inherited_tools = (specs: ToolSpec[], own: Tool[], refusal: (name: string) => string): Tool[] => {
  const by_name = new Map(own.map((tool) => [tool.spec.name, tool]));
  const listed = new Set(specs.map((spec) => spec.name));
  return [
    ...specs.map((spec) => {
      const tool = by_name.get(spec.name);
      return tool ? { ...tool, spec } : refused(spec, refusal);
    }),
    ...own.filter((tool) => !listed.has(tool.spec.name)),
  ];
};
