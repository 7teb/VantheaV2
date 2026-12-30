import { memo, useState } from "react";
import type { ReasoningStep } from "../../../shared/chat.ts";
import { class_names } from "../../components/class-names.ts";
import { CollapsibleBody } from "../../components/Collapsible.tsx";
import { ChevronRightIcon } from "../../components/icons.tsx";
import { LabelMorph } from "../../components/LabelMorph.tsx";
import { Markdown } from "../../components/Markdown.tsx";
import { use_t } from "../../i18n/index.ts";
import { reasoning_head } from "../chat/reasoning-head.ts";
import { WorkingLetters } from "../../components/WorkingLetters.tsx";
import { ThinkingTokens } from "./ThinkingTokens.tsx";
import "./ThoughtRow.css";

type ThoughtRowProps = { step: ReasoningStep; live: boolean; pending?: boolean; tokens?: number };

export const ThoughtRow = memo(({ step, live, pending = false, tokens }: ThoughtRowProps) => {
  const t = use_t();
  const [open, set_open] = useState(false);
  const [seen, set_seen] = useState(false);
  const { label, expandable, working } = reasoning_head(t, step, live);
  return (
    <div className="thought-row" data-open={expandable && open} data-pending={pending || undefined}>
      <button
        type="button"
        className="tool-row-head"
        disabled={!expandable}
        aria-expanded={expandable ? open : undefined}
        onClick={() => {
          set_seen(true);
          set_open(!open);
        }}
      >
        <span className="tool-row-icon">
          <i className="thought-mark" />
        </span>
        <span className={class_names("tool-row-label", working && "is-working")}>
          <LabelMorph morph_key={`${working}:${label}`}>
            <WorkingLetters text={label} active={working} />
          </LabelMorph>
          {pending && <ThinkingTokens tokens={tokens} />}
        </span>
        {expandable && <ChevronRightIcon className="tool-row-chevron" />}
      </button>
      {expandable && (
        <CollapsibleBody open={open}>
          <div className="reasoning-body">{seen && <Markdown text={step.text} className="reasoning-markdown" />}</div>
        </CollapsibleBody>
      )}
    </div>
  );
});
