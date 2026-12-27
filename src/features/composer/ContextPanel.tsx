import { useState } from "react";
import type { ContextUsage } from "../../../shared/chat.ts";
import type { CompactResult } from "../../../shared/ipc/chats.ts";
import { Button, IconButton } from "../../components/Button.tsx";
import { result_keys } from "../../components/ContextRing.tsx";
import { ChevronDownIcon, CloseIcon } from "../../components/icons.tsx";
import { compact_tokens } from "../../components/token-count.ts";
import { use_layer, use_presence, type Presence } from "../../components/use-layer.ts";
import { WorkingLetters } from "../../components/WorkingLetters.tsx";
import { use_t, type MessageKey } from "../../i18n/index.ts";
import { compact_now } from "../../state/composer.ts";
import { close_panel, composer_panel_store } from "../../state/composer-panel.ts";
import { use_store } from "../../state/use-store.ts";
import { CompactThreshold } from "./CompactThreshold.tsx";
import { use_chat_busy, use_model_context, use_shown_context } from "./composer-hooks.ts";
import { context_rows, share_text, type ContextPart } from "./context-rows.ts";
import "./ContextPanel.css";

const part_keys: Record<ContextPart, MessageKey> = {
  messages: "context.part_messages",
  tools: "context.part_tools",
  system: "context.part_system",
  used: "context.part_used",
  free: "context.part_free",
};

const ContextDetails = ({ usage }: { usage: ContextUsage }) => {
  const t = use_t();
  return (
    <ul className="context-rows">
      {context_rows(usage).map((row) => (
        <li key={row.part}>
          <span className="context-row-label">{t(part_keys[row.part])}</span>
          <b>{compact_tokens(row.tokens)}</b>
          <span className="context-row-share">{share_text(row.tokens, usage.limit)}</span>
        </li>
      ))}
    </ul>
  );
};

type ContextPanelProps = { panel_key: string; chat_id: string | null };

const ContextCard = ({ panel_key, chat_id, presence }: ContextPanelProps & { presence: Presence }) => {
  const t = use_t();
  const { usage } = use_shown_context(chat_id);
  const { model, setting } = use_model_context(chat_id);
  const busy = use_chat_busy(chat_id);
  const [details, set_details] = useState(false);
  const [running, set_running] = useState(false);
  const [result, set_result] = useState<CompactResult["status"] | null>(null);
  const close = () => close_panel(panel_key, "context");
  use_layer(presence.state === "open", close);

  const percent = usage && usage.limit > 0 ? Math.round(Math.min(1, usage.used / usage.limit) * 100) : 0;

  const run_compact = async (id: string) => {
    set_running(true);
    set_result(null);
    set_result(await compact_now(id));
    set_running(false);
  };

  return (
    <div className="context-panel composer-panel composer-dock-card" data-state={presence.state} role="region" aria-label={t("context.title")} onAnimationEnd={presence.on_animation_end}>
      <div className="composer-panel-inner">
        <div className="context-panel-head">
          <span className="context-panel-title">{t("context.title")}</span>
          {usage && (
            <button type="button" className="context-panel-details" aria-expanded={details} onClick={() => set_details(!details)}>
              {t(details ? "context.less" : "context.details")}
              <ChevronDownIcon />
            </button>
          )}
          <IconButton size="sm" className="context-panel-close" label={t("context.close")} onClick={close}>
            <CloseIcon />
          </IconButton>
        </div>
        {usage ? (
          <>
            <div className="context-panel-total">
              <span>
                <b>{compact_tokens(usage.used)}</b> / {t("context.limit_tokens", { n: compact_tokens(usage.limit) })}
              </span>
              <span className="context-panel-percent" data-level={percent >= 90 ? "high" : undefined}>
                {percent}%
              </span>
            </div>
            <div className="context-panel-fold" data-open={details} inert={!details}>
              <div>
                <ContextDetails usage={usage} />
              </div>
            </div>
          </>
        ) : (
          <div className="context-panel-note">{t("context.not_measured")}</div>
        )}
        {result && (
          <div className="context-panel-note" data-status={result}>
            {t(result_keys[result])}
          </div>
        )}
        <div className="context-panel-foot">
          {model && <CompactThreshold model={model} setting={setting} />}
          {chat_id !== null && usage && (
            <Button className={running ? "context-panel-compact is-working" : "context-panel-compact"} disabled={busy || running} onClick={() => void run_compact(chat_id)}>
              {running ? <WorkingLetters text={t("context.compacting")} /> : t("context.compact_now")}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
};

export const ContextPanel = ({ panel_key, chat_id }: ContextPanelProps) => {
  const open = use_store(composer_panel_store, (state) => state?.key === panel_key && state.panel === "context");
  const presence = use_presence(open);
  return presence.mounted ? <ContextCard panel_key={panel_key} chat_id={chat_id} presence={presence} /> : null;
};
