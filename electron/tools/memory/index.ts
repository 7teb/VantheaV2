import { new_memory_id } from "../../memory/records.ts";
import { confirm_memory, find_memory, memory_loaded, remove_memory, scoped_memories } from "../../memory/store.ts";
import { manual_memory_key, memory_handle, memory_kinds, memory_text_chars, redact_secrets, type MemoryKind } from "../../memory/text.ts";
import { chat_home_of } from "../../chats/workspace.ts";
import { path_key } from "../../storage/paths.ts";
import { require_string } from "../browser/common.ts";
import { define_tool, ToolArgumentError, type Tool, type ToolResult } from "../types.ts";

type MemoryAction = "remember" | "forget" | "list";

const result = (status: ToolResult["status"], action: MemoryAction, text: string, view_text: string): ToolResult => ({
  status,
  text,
  view: { kind: "memory", action, text: view_text },
});

const unavailable = (action: MemoryAction) =>
  result("failed", action, "The memory store failed to load at startup, so memories cannot be used right now. Tell the user to check the app log.", "");

const memory_enabled = (settings: { memory: { enabled: boolean } }) => settings.memory.enabled;

const remember_tool = define_tool<{ text: string; kind: MemoryKind }>({
  spec: {
    name: "remember",
    description:
      "Save ONE short durable fact about the user to your long-term memory, so it is available in future chats. Use it when the user states a stable preference, convention, workflow rule, or fact about their stack that will still matter in unrelated future chats, or explicitly asks you to remember something. On your own, do NOT save one-off task details, transient state, secrets, or file contents; when the user explicitly asks you to save something, such as their email address, save it. To change a saved memory, forget the old one and remember the new version. It saves at once in every permission mode, without approval or review.",
    parameters: {
      type: "object",
      properties: {
        text: { type: "string", description: "The single durable fact to save, one concise self-contained sentence." },
        kind: {
          type: "string",
          enum: [...memory_kinds],
          description:
            "global_preference: how the user wants you to work or communicate, in every project. global_environment: a stable fact about the user's machine, stack or tools. project_rule: a rule that applies only to the project of this chat.",
        },
      },
      required: ["text", "kind"],
      additionalProperties: false,
    },
  },
  profiles: ["main"],
  available: memory_enabled,
  parse: (raw) => {
    const text = require_string(raw, "text").trim();
    if (text.length > memory_text_chars) {
      throw new ToolArgumentError(`text is ${text.length} characters, over the ${memory_text_chars}-character limit for one memory. Nothing was saved. Shorten the fact and call remember again.`);
    }
    const kind = memory_kinds.find((entry) => entry === raw.kind);
    if (!kind) {
      throw new ToolArgumentError(`kind must be one of ${memory_kinds.join(", ")}. Nothing was saved.`);
    }
    return { text, kind };
  },
  run: async (ctx, args) => {
    if (!memory_loaded()) {
      return unavailable("remember");
    }
    const project = path_key(await chat_home_of(ctx.chat_id));
    const text = redact_secrets(args.text, memory_text_chars);
    const now = new Date().toISOString();
    const saved = await confirm_memory({
      id: new_memory_id(),
      key: manual_memory_key(args.kind, text),
      kind: args.kind,
      scope: args.kind === "project_rule" ? "project" : "global",
      project_path: args.kind === "project_rule" ? project : "",
      text,
      evidence: args.text,
      confidence: 1,
      status: "confirmed",
      source_chat_id: ctx.chat_id,
      source_message_id: ctx.turn_id,
      created_at: now,
      updated_at: now,
    });
    return result("done", "remember", `Saved to memory as (${memory_handle(saved.id)}) [${saved.scope}/${saved.kind}]: ${saved.text}`, saved.text);
  },
});

const forget_tool = define_tool<{ id: string }>({
  spec: {
    name: "forget",
    description:
      "Delete ONE saved memory, a global one or one of this chat's project. Call list_memories first if you are unsure which id to use. It deletes at once in every permission mode, without approval or review.",
    parameters: {
      type: "object",
      properties: { id: { type: "string", description: "The memory's handle from the parentheses (for example a1b2c3), or its exact text." } },
      required: ["id"],
      additionalProperties: false,
    },
  },
  profiles: ["main"],
  available: memory_enabled,
  parse: (raw) => ({ id: require_string(raw, "id").trim() }),
  run: async (ctx, args) => {
    if (!memory_loaded()) {
      return unavailable("forget");
    }
    const target = find_memory(args.id, await chat_home_of(ctx.chat_id));
    if (!target) {
      return result("failed", "forget", `No memory matches "${args.id.slice(0, 120)}". Call list_memories to see the memories of this chat with their ids.`, "");
    }
    if (!(await remove_memory(target.id))) {
      return result("failed", "forget", "That memory no longer exists, nothing was deleted.", target.text);
    }
    return result("done", "forget", `Deleted the memory (${memory_handle(target.id)}): ${target.text}`, target.text);
  },
});

const list_memories_tool = define_tool<Record<string, never>>({
  spec: {
    name: "list_memories",
    description:
      "List the saved long-term memories that apply in this chat, the global ones and those of its project, each with its id, the short handle forget takes. Memories of other projects are never listed. Read-only, runs without approval. Call it before forget to pick the right memory, or when the user asks what you remember about them.",
    parameters: { type: "object", properties: {}, additionalProperties: false },
  },
  profiles: ["main", "plan"],
  concurrent: true,
  available: memory_enabled,
  parse: () => ({}),
  run: async (ctx) => {
    if (!memory_loaded()) {
      return unavailable("list");
    }
    const lines = scoped_memories(await chat_home_of(ctx.chat_id)).map((entry) => `(${memory_handle(entry.id)}) [${entry.scope}/${entry.kind}] ${entry.text}`);
    if (!lines.length) {
      return result("done", "list", "No memories are saved yet.", "");
    }
    return result("done", "list", `${lines.length} saved memories:\n${lines.join("\n")}`, lines.join("\n"));
  },
});

export const memory_tools: Tool[] = [remember_tool, forget_tool, list_memories_tool];
