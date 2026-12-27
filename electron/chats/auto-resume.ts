import type { AutoResume } from "../../shared/chat.ts";
import { save_meta_field } from "./meta-field.ts";

export const save_auto_resume = (chat_id: string, entry: AutoResume | null): Promise<void> => save_meta_field(chat_id, "auto_resume", entry);
