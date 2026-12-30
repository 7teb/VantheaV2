import type { ChatMeta, ChatSummary, Message } from "../../shared/chat.ts";
import type { QuestionStates } from "../../shared/questions.ts";
import type { ClaudeSessionRef } from "../claude/runtime.ts";

export type ChatBody = { summary: ChatSummary | null; messages: Message[]; questions: QuestionStates; claude_session?: ClaudeSessionRef };

export type ChatRemovedListener = (chat_id: string, meta: ChatMeta, claude_session: ChatBody["claude_session"]) => void;

export type ChatDirs = { index_file: string; data_dir: string; search_dir: string };

export type ChatEvents = {
  changed: (meta: ChatMeta) => void;
  removed: (chat_id: string) => void;
  appended: (chat_id: string, message: Message) => void;
  truncated: (chat_id: string, message_id: string) => void;
  questions: (chat_id: string, questions: QuestionStates) => void;
};

export const metas = new Map<string, ChatMeta>();

export const bodies = new Map<string, ChatBody>();

export const refs = new Map<string, number>();

let dirs: ChatDirs | null = null;

let loaded = false;

let events: ChatEvents | null = null;

export const reset_chat_state = (next_dirs: ChatDirs, next_events: ChatEvents) => {
  metas.clear();
  bodies.clear();
  refs.clear();
  loaded = false;
  dirs = next_dirs;
  events = next_events;
};

export const chat_dirs = (): ChatDirs => {
  if (!dirs) {
    throw new Error("chats used before init_chats");
  }
  return dirs;
};

export const chat_events = (): ChatEvents => {
  if (!events) {
    throw new Error("chats used before init_chats");
  }
  return events;
};

export const mark_chats_loaded = () => {
  loaded = true;
};

export const chats_loaded = (): boolean => loaded;

export const announce = (chat_id: string) => {
  const meta = metas.get(chat_id);
  if (meta) {
    chat_events().changed({ ...meta });
  }
};

export const sorted_metas = (): ChatMeta[] => [...metas.values()].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
