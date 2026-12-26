import { useState, type ReactNode } from "react";
import type { AssistantMessage, RetryState, TurnError, TurnErrorKind } from "../../../shared/chat.ts";
import { chatgpt_usage_url } from "../../../shared/chatgpt.ts";
import { Button } from "../../components/Button.tsx";
import { CollapsibleBody } from "../../components/Collapsible.tsx";
import { ChevronRightIcon, CircleAlertIcon, CloudAlertIcon, ExternalLinkIcon } from "../../components/icons.tsx";
import { use_clock } from "../../components/use-clock.ts";
import { use_t } from "../../i18n/index.ts";
import type { MessageKey } from "../../i18n/translate.ts";
import { continue_turn, open_external } from "../../state/chat-actions.ts";
import { chatgpt_store } from "../../state/chatgpt.ts";
import { open_settings } from "../../state/ui.ts";
import { use_store } from "../../state/use-store.ts";
import { WorkingLetters } from "../../components/WorkingLetters.tsx";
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
      {retry.reason && <span className="retry-banner-reason">{retry.reason}</span>}
    </div>
  );
};

const error_keys: Record<TurnErrorKind, MessageKey> = {
  rate_limited: "chat.error_rate_limited",
  provider_unavailable: "chat.error_provider_unavailable",
  stream_interrupted: "chat.error_stream_interrupted",
  timeout: "chat.error_timeout",
  empty_answer: "chat.error_empty_answer",
  context_limit: "chat.error_context_limit",
  policy: "chat.error_policy",
  auth: "chat.error_auth",
  credits: "chat.error_credits",
  bad_request: "chat.error_bad_request",
  app_closed: "chat.error_app_closed",
  hook: "hooks.error_turn",
  internal: "chat.error_internal",
  plan_auth: "chat.error_plan_auth",
  plan_limit: "chat.error_plan_limit",
  plan_blocked: "chat.error_plan_blocked",
  plan_model: "chat.error_plan_model",
  claude_auth: "chat.error_claude_auth",
  claude_limit: "chat.error_claude_limit",
  claude_blocked: "chat.error_claude_blocked",
  claude_model: "chat.error_claude_model",
  claude_process: "chat.error_claude_process",
};

const PlanAction = ({ kind }: { kind: TurnErrorKind }) => {
  const t = use_t();
  if (kind === "plan_limit") {
    return (
      <div className="error-card-actions">
        <Button
          size="sm"
          icon_end={<ExternalLinkIcon />}
          aria-label={t("billing.manage_usage_aria")}
          onClick={() => open_external(chatgpt_usage_url)}
        >
          {t("billing.manage_usage")}
        </Button>
      </div>
    );
  }
  if (kind === "plan_auth" || kind === "claude_auth") {
    return (
      <div className="error-card-actions">
        <Button size="sm" onClick={() => open_settings("general")}>
          {t("billing.open_settings")}
        </Button>
      </div>
    );
  }
  return null;
};

export const ErrorCard = ({ error, action }: { error: TurnError; action?: ReactNode }) => {
  const t = use_t();
  const [open, set_open] = useState(false);
  const email = use_store(chatgpt_store, (account) => account?.email ?? null);
  return (
    <div className="error-card enter-fade-up" data-open={open}>
      <div className="error-card-head">
        <CircleAlertIcon />
        <span className="error-card-title">
          {t(error_keys[error.kind])}
          {error.kind === "plan_limit" && email && <span className="error-card-account">{email}</span>}
        </span>
        {error.message && (
          <button type="button" className="error-card-toggle" aria-expanded={open} onClick={() => set_open(!open)}>
            <span>{t("chat.error_details")}</span>
            <ChevronRightIcon />
          </button>
        )}
      </div>
      <PlanAction kind={error.kind} />
      {action}
      {error.message && (
        <CollapsibleBody open={open}>
          <pre className="error-card-raw">{error.message}</pre>
        </CollapsibleBody>
      )}
    </div>
  );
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
      <span className="interrupted-text">{t(error?.kind === "app_closed" ? "chat.interrupted_restart" : "chat.interrupted_note_once")}</span>
      {can_continue && (
        <Button variant="secondary" disabled={pending} onClick={() => void resume()}>
          {t("chat.interrupted_continue")}
        </Button>
      )}
      {failure && <span className="inline-error">{failure}</span>}
    </div>
  );
};

type TurnOutcomeProps = { chat_id: string; message: AssistantMessage; has_content: boolean; can_continue: boolean; can_resume: boolean };

export const TurnOutcome = ({ chat_id, message, has_content, can_continue, can_resume }: TurnOutcomeProps) => {
  const t = use_t();
  switch (message.status) {
    case "streaming":
    case "stopped":
      return null;
    case "interrupted":
      return <InterruptedRow chat_id={chat_id} error={message.error} can_continue={can_continue} />;
    case "failed":
      return (
        <ErrorCard
          error={message.error ?? { kind: "internal", message: "" }}
          action={can_resume && message.error?.kind === "claude_limit" && <ResumeAction chat_id={chat_id} message_id={message.id} error={message.error} />}
        />
      );
    case "blocked":
      return message.error ? <ErrorCard error={message.error} /> : <div className="assistant-note">{t("chat.blocked")}</div>;
    case "done":
      return has_content ? null : <div className="assistant-note">{t("chat.empty_answer")}</div>;
  }
};
