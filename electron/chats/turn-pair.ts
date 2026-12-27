import type { AssistantMessage, UserMessage } from "../../shared/chat.ts";
import { persist_index, save_edit, schedule_save } from "./persist.ts";
import { attachment_ids, change_refs } from "./refs.ts";
import { bodies, chat_events, metas } from "./state.ts";
import { get_chat } from "./store.ts";

export const append_turn_pair = async (chat_id: string, user: UserMessage | null, assistant: AssistantMessage, touch = true): Promise<void> => {
  await get_chat(chat_id);
  const body = bodies.get(chat_id);
  const stored = metas.get(chat_id);
  if (!body || !stored) throw new Error(`chat ${chat_id} not found`);
  const pair = user ? [user, assistant] : [assistant];
  const taken = body.messages.find((message) => pair.some((entry) => entry.id === message.id));
  if (taken) throw new Error(`message ${taken.id} already exists in chat ${chat_id}`);
  const messages = [...body.messages, ...pair];
  const patch = { message_count: messages.length, ...(touch ? { updated_at: new Date().toISOString() } : {}) };
  await save_edit({ ...stored, ...patch }, { ...body, messages }, () => {
    const current = bodies.get(chat_id) ?? body;
    const appended = [...current.messages, ...pair];
    change_refs(attachment_ids(current.messages), attachment_ids(appended));
    bodies.set(chat_id, { ...current, messages: appended });
    metas.set(chat_id, { ...(metas.get(chat_id) ?? stored), ...patch });
  });
  schedule_save(chat_id);
  void persist_index().catch((error) => console.error(`[chats] saving the index after starting a turn in chat ${chat_id} failed:`, error));
  const meta = metas.get(chat_id);
  if (meta) {
    chat_events().changed({ ...meta });
  }
  if (user) chat_events().appended(chat_id, user);
  chat_events().appended(chat_id, assistant);
};
