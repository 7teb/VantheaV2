import { useId, useState, type ReactNode } from "react";
import type { TurnError } from "../../../shared/chat.ts";
import { chatgpt_usage_url } from "../../../shared/chatgpt.ts";
import { Button } from "../../components/Button.tsx";
import { CollapsibleBody } from "../../components/Collapsible.tsx";
import { ChevronRightIcon, ExternalLinkIcon } from "../../components/icons.tsx";
import { CopyButton } from "../../components/MarkdownCopy.tsx";
import { use_t } from "../../i18n/index.ts";
import { open_external } from "../../state/chat-actions.ts";
import { chatgpt_store } from "../../state/chatgpt.ts";
import { compact_now, composer_store } from "../../state/composer.ts";
import { open_settings } from "../../state/ui.ts";
import { use_store } from "../../state/use-store.ts";
import { compact_notes } from "../composer/context-options.ts";
import { error_looks, shown_kind, type ErrorAction } from "./error-looks.ts";
import "./ErrorCard.css";

const openrouter_credits_url = "https://openrouter.ai/credits";

export type ErrorHandlers = { compact_chat?: string; on_retry?: () => void; resume?: ReactNode };

const CompactAction = ({ chat_id }: { chat_id: string }) => {
  const t = use_t();
  const running = use_store(composer_store, (state) => state.compacting[chat_id] === true);
  const [note, set_note] = useState("");
  const compact = async () => {
    const status = await compact_now(chat_id);
    set_note(status === "done" ? "" : t(compact_notes[status].key));
  };
  return (
    <>
      <Button size="sm" disabled={running} onClick={() => void compact()}>
        {t(running ? "context.compacting" : "context.compact_now")}
      </Button>
      {note && <span className="inline-error">{note}</span>}
    </>
  );
};

const LinkAction = ({ url, label, name }: { url: string; label: string; name?: string }) => (
  <Button size="sm" icon_end={<ExternalLinkIcon plain size={13} />} aria-label={name} onClick={() => open_external(url)}>
    {label}
  </Button>
);

const ActionButton = ({ action, handlers }: { action: ErrorAction; handlers: ErrorHandlers }) => {
  const t = use_t();
  switch (action) {
    case "retry":
      return handlers.on_retry ? <Button size="sm" onClick={handlers.on_retry}>{t("common.retry")}</Button> : null;
    case "settings":
      return <Button size="sm" onClick={() => open_settings("general")}>{t("billing.open_settings")}</Button>;
    case "usage":
      return <LinkAction url={chatgpt_usage_url} label={t("billing.manage_usage")} name={t("billing.manage_usage_aria")} />;
    case "credits":
      return <LinkAction url={openrouter_credits_url} label={t("billing.manage_credits")} />;
    case "compact":
      return handlers.compact_chat ? <CompactAction chat_id={handlers.compact_chat} /> : null;
    case "resume":
      return handlers.resume ?? null;
    case null:
      return null;
  }
};

type ErrorCardProps = ErrorHandlers & { error: TurnError; tools?: ReactNode };

export const ErrorCard = ({ error, tools, ...handlers }: ErrorCardProps) => {
  const t = use_t();
  const details_id = useId();
  const [open, set_open] = useState(false);
  const email = use_store(chatgpt_store, (account) => account?.email ?? null);
  const kind = shown_kind(error);
  const { title, icon: KindIcon, action } = error_looks[kind];
  const has_details = kind !== "no_key" && error.message.trim() !== "";
  return (
    <div className="error-card enter-fade-up">
      <div className="error-card-head">
        <KindIcon size={17} plain />
        <span className="error-card-title">
          {t(title)}
          {kind === "plan_limit" && email && <span className="error-card-account">{email}</span>}
        </span>
      </div>
      <div className="error-card-controls">
        <ActionButton action={action} handlers={handlers} />
        {has_details && (
          <button type="button" className="error-card-toggle" aria-expanded={open} aria-controls={details_id} onClick={() => set_open(!open)}>
            {t("chat.error_details")}
            <ChevronRightIcon plain />
          </button>
        )}
        {tools}
      </div>
      {has_details && (
        <CollapsibleBody id={details_id} open={open}>
          <div className="error-card-details">
            <pre className="error-card-raw" dir="auto">{error.message}</pre>
            <CopyButton text={error.message} label={t("chat.error_copy")} />
          </div>
        </CollapsibleBody>
      )}
    </div>
  );
};
