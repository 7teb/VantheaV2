import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { PrimaryButton } from "../../../components/Button.tsx";
import { ArrowUpIcon } from "../../../components/icons.tsx";
import { use_t } from "../../../i18n/index.ts";
import { agent_messages_store, send_agent_message, set_agent_draft } from "../../../state/agent-messages.ts";
import type { RunRef } from "../../../state/agents-reduce.ts";
import { layout_store } from "../../../state/layout.ts";
import { use_store } from "../../../state/use-store.ts";
import { shortcut_hint, shortcut_matches } from "../../shell/shortcuts.ts";
import "./agent-messages.css";

type AgentComposerProps = { run: RunRef; name: string; on_sent: () => void };

const mention_gap = 6;

export const AgentComposer = ({ run, name, on_sent }: AgentComposerProps) => {
  const t = use_t();
  const area = useRef<HTMLTextAreaElement>(null);
  const mention = useRef<HTMLSpanElement>(null);
  const [indent, set_indent] = useState(0);
  const text = use_store(agent_messages_store, (state) => state.drafts[run.run_id] ?? "");
  const placeholder = t("agent.message_placeholder", { name });

  useLayoutEffect(() => set_indent((mention.current?.offsetWidth ?? 0) + mention_gap), [name]);

  useLayoutEffect(() => {
    const node = area.current;
    if (!node) {
      return;
    }
    node.style.height = "auto";
    if (text !== "") {
      node.style.height = `${node.scrollHeight}px`;
    }
  }, [text, indent]);

  const send = () => {
    if (!text.trim()) {
      return;
    }
    void send_agent_message(run);
    on_sent();
  };

  const on_key_down = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      event.currentTarget.blur();
      return;
    }
    const { touch, fine_pointer } = layout_store.get();
    if (!shortcut_matches("send", event) || event.nativeEvent.isComposing || (touch && !fine_pointer)) {
      return;
    }
    event.preventDefault();
    send();
  };

  return (
    <div className="agent-composer">
      <div className="agent-composer-field">
        <span ref={mention} className="agent-composer-mention" aria-hidden="true">
          @{name}
        </span>
        <textarea
          ref={area}
          rows={1}
          value={text}
          placeholder={placeholder}
          aria-label={placeholder}
          style={{ textIndent: indent }}
          onChange={(event) => set_agent_draft(run.run_id, event.target.value)}
          onKeyDown={on_key_down}
        />
      </div>
      <PrimaryButton label={t("composer.send")} hint={shortcut_hint("send", t)} icon={<ArrowUpIcon />} disabled={!text.trim()} onClick={send} />
    </div>
  );
};
