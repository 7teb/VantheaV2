import type { AutoResume, ChatMeta } from "../../shared/chat.ts";
import { persist_index, schedule_save } from "./persist.ts";
import { bodies, chat_events, metas } from "./state.ts";

export const save_auto_resume = async (chat_id: string, entry: AutoResume | null): Promise<void> => {
  const meta = metas.get(chat_id);
  if (!meta || (!meta.auto_resume && !entry)) {
    return;
  }
  const next: ChatMeta = { ...meta };
  if (entry) {
    next.auto_resume = entry;
  } else {
    delete next.auto_resume;
  }
  metas.set(chat_id, next);
  if (bodies.has(chat_id)) {
    schedule_save(chat_id);
  }
  await persist_index();
  chat_events().changed({ ...next });
};
