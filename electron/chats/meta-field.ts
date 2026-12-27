import type { ChatMeta } from "../../shared/chat.ts";
import { persist_index, schedule_save } from "./persist.ts";
import { bodies, chat_events, metas } from "./state.ts";

export const save_meta_field = async <Key extends "auto_resume" | "suggestion">(chat_id: string, key: Key, value: ChatMeta[Key] | null): Promise<void> => {
  const meta = metas.get(chat_id);
  if (!meta || (!meta[key] && !value)) {
    return;
  }
  const next: ChatMeta = { ...meta };
  if (value) {
    next[key] = value;
  } else {
    delete next[key];
  }
  metas.set(chat_id, next);
  if (bodies.has(chat_id)) {
    schedule_save(chat_id);
  }
  await persist_index();
  chat_events().changed({ ...next });
};
