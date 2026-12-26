import { useState } from "react";
import type { TurnError } from "../../../shared/chat.ts";
import { Button } from "../../components/Button.tsx";
import { use_minute_clock } from "../../components/use-clock.ts";
import { use_language, use_t } from "../../i18n/index.ts";
import { set_auto_resume } from "../../state/chat-actions.ts";
import { chats_store } from "../../state/chats.ts";
import { use_store } from "../../state/use-store.ts";
import { clock_label } from "../scheduled/scheduled-time.ts";

type ResumeActionProps = { chat_id: string; message_id: string; error: TurnError };

export const ResumeAction = ({ chat_id, message_id, error }: ResumeActionProps) => {
  const t = use_t();
  const language = use_language();
  const now = use_minute_clock();
  const pending_at = use_store(chats_store, (state) => {
    const entry = state.list.find((chat) => chat.id === chat_id)?.auto_resume;
    return entry?.message_id === message_id ? entry.at : null;
  });
  const [busy, set_busy] = useState(false);
  const [failure, set_failure] = useState("");
  const offered_at = error.resets_at && Date.parse(error.resets_at) > now ? error.resets_at : null;
  const at = pending_at ?? offered_at;
  if (at === null) {
    return null;
  }
  const time = clock_label(at, now, language);
  const toggle = async () => {
    set_busy(true);
    const result = await set_auto_resume(chat_id, message_id, pending_at === null);
    set_failure(result.ok ? "" : result.error);
    set_busy(false);
  };
  return (
    <div className="error-card-actions">
      {pending_at !== null && <span className="error-card-resume">{t("chat.auto_resume_pending", { time })}</span>}
      <Button size="sm" disabled={busy} onClick={() => void toggle()}>
        {pending_at === null ? t("chat.auto_resume_offer", { time }) : t("chat.auto_resume_cancel")}
      </Button>
      {failure && <span className="inline-error">{failure}</span>}
    </div>
  );
};
