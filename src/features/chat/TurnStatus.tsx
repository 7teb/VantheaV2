import { useState, type ReactNode } from "react";
import type { AssistantMessage, RetryState, TurnError } from "../../../shared/chat.ts";
import { Button } from "../../components/Button.tsx";
import { CloudAlertIcon } from "../../components/icons.tsx";
import { use_clock } from "../../components/use-clock.ts";
import { WorkingLetters } from "../../components/WorkingLetters.tsx";
import { use_t } from "../../i18n/index.ts";
import type { Translate } from "../../i18n/translate.ts";
import { continue_turn } from "../../state/chat-actions.ts";
import { retry_reason } from "./compaction-line.ts";
import { error_looks } from "./error-looks.ts";
import { ErrorCard } from "./ErrorCard.tsx";
import { ResumeAction } from "./ResumeAction.tsx";
import "./TurnStatus.css";

export const RetryBanner = ({ retry }: { retry: RetryState }) => {
  const t = use_t();
  const now = use_clock(true);
  const seconds = Math.ceil((retry.until - now) / 1000);
  return (
    <div className="retry-banner enter-fade-up">
      <CloudAlertIcon />
      <span className="is-working"><WorkingLetters text={t("status.retrying", { n: retry.attempt, total: retry.max })} /></span>
      {seconds > 0 && <span className="retry-banner-wait">{t("chat.retry_in", { n: seconds })}</span>}
      {retry.reason && <span className="retry-banner-reason">{retry_reason(t, retry.reason)}</span>}
    </div>
  );
};

export const interrupted_text = (t: Translate, error: TurnError | null): string => {
  if (error?.kind === "app_closed") {
    return t("chat.interrupted_restart");
  }
  if (!error || error.kind === "stream_interrupted") {
    return t("chat.interrupted_note_once");
  }
  return `${t(error_looks[error.kind].title)} ${t("chat.interrupted_kept")}`;
};

type InterruptedRowProps = { chat_id: string; error: TurnError | null; can_continue: boolean };

const InterruptedRow = ({ chat_id, error, can_continue }: InterruptedRowProps) => {
  const t = use_t();
  const [pending, set_pending] = useState(false);
  const [failure, set_failure] = useState("");
  const resume = async () => {
    set_pending(true);
    const result = await continue_turn(chat_id);
    set_failure(result.ok ? "" : result.error);
    set_pending(false);
  };
  return (
    <div className="interrupted-row enter-fade-up">
      <CloudAlertIcon />
      <span className="interrupted-text">{interrupted_text(t, error)}</span>
      {can_continue && (
        <Button variant="secondary" disabled={pending} onClick={() => void resume()}>
          {t("chat.interrupted_continue")}
        </Button>
      )}
      {failure && <span className="inline-error">{failure}</span>}
    </div>
  );
};

type TurnOutcomeProps = {
  chat_id: string;
  message: AssistantMessage;
  has_content: boolean;
  can_continue: boolean;
  can_resume: boolean;
  on_retry?: () => void;
  tools?: ReactNode;
};

export const TurnOutcome = ({ chat_id, message, has_content, can_continue, can_resume, on_retry, tools }: TurnOutcomeProps) => {
  const t = use_t();
  switch (message.status) {
    case "streaming":
    case "stopped":
      return null;
    case "interrupted":
      return <InterruptedRow chat_id={chat_id} error={message.error} can_continue={can_continue} />;
    case "failed": {
      const error = message.error ?? { kind: "internal", message: "" };
      return (
        <ErrorCard
          error={error}
          tools={tools}
          on_retry={on_retry}
          compact_chat={can_continue ? chat_id : undefined}
          resume={can_resume && <ResumeAction chat_id={chat_id} message_id={message.id} error={error} />}
        />
      );
    }
    case "blocked":
      return message.error ? <ErrorCard error={message.error} tools={tools} /> : <div className="assistant-note">{t("chat.blocked")}</div>;
    case "done":
      return has_content ? null : <div className="assistant-note">{t("chat.empty_answer")}</div>;
  }
};
