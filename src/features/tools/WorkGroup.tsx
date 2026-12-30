import { memo, useRef, useState } from "react";
import type { ReasoningStep, ToolStep } from "../../../shared/chat.ts";
import { class_names } from "../../components/class-names.ts";
import { CollapsibleBody } from "../../components/Collapsible.tsx";
import { DotSpinner } from "../../components/DotSpinner.tsx";
import { ChevronRightIcon, SquareTerminalToolIcon } from "../../components/icons.tsx";
import { LabelMorph } from "../../components/LabelMorph.tsx";
import { use_t } from "../../i18n/index.ts";
import type { RunRef } from "../../state/agents-reduce.ts";
import { MainMessageRow } from "../chat/MainMessageRow.tsx";
import { NoticeRow } from "../chat/StepRows.tsx";
import { AgentCritter } from "./AgentCritter.tsx";
import { ApprovalCard } from "./ApprovalCard.tsx";
import { use_fitted_phrases } from "./fitted-phrases.ts";
import { group_head, open_head } from "./group-head.ts";
import { ReviewingLabel } from "./ReviewPending.tsx";
import { ThinkingTokens } from "./ThinkingTokens.tsx";
import { ThoughtRow } from "./ThoughtRow.tsx";
import { tool_icons } from "./registry.tsx";
import { is_active_status, tool_meta } from "./tool-meta.ts";
import { ToolRow } from "./ToolRow.tsx";
import { use_held_label } from "./use-held-label.ts";
import { use_live_workflow } from "./use-live-workflow.ts";
import { use_pinned_bottom } from "./use-pinned-bottom.ts";
import { live_thought, row_key, shown_step, work_tools, type WorkStep } from "./work-steps.ts";
import { WorkingLetters } from "../../components/WorkingLetters.tsx";
import "./tools.css";
import "./tools-touch.css";
import "./tool-motion.css";
import "./WorkGroup.css";

type ApprovalsProps = { chat_id: string; steps: ToolStep[]; run?: RunRef };

const Approvals = ({ chat_id, steps, run }: ApprovalsProps) => (
  <>
    {steps.map((step) =>
      step.status === "awaiting_approval" && step.approval?.request_id ? (
        <ApprovalCard key={step.approval.request_id} chat_id={chat_id} request={step.approval} run={run} />
      ) : null,
    )}
  </>
);

type SingleStepProps = { chat_id: string; step: ToolStep; streaming: boolean; tail: boolean; run?: RunRef };

const SingleStep = ({ chat_id, step, streaming, tail, run }: SingleStepProps) => (
  <div className="work-single" data-live={streaming || undefined}>
    <CollapsibleBody open>
      <div>
        <ToolRow chat_id={chat_id} step={step} running={streaming && (tail || is_active_status(step.status))} main_chat={run === undefined} />
      </div>
    </CollapsibleBody>
    <Approvals chat_id={chat_id} steps={[step]} run={run} />
  </div>
);

const DeniedCount = ({ denied }: { denied: number }) => {
  const t = use_t();
  return denied > 0 ? <span className="tool-row-status is-denied">{t(denied === 1 ? "tools.group_denied_one" : "tools.group_denied_other", { n: denied })}</span> : null;
};

const GroupIcon = ({ steps }: { steps: WorkStep[] }) => {
  const first = work_tools(steps)[0];
  if (!first) {
    return <SquareTerminalToolIcon plain />;
  }
  const icon = tool_meta(first).icon;
  if (icon === "agent" && first.status !== "denied") {
    return <AgentCritter step={first} />;
  }
  const Icon = tool_icons[icon];
  return <Icon plain />;
};

const pending_thought: ReasoningStep = { id: "pending", round: 0, kind: "reasoning", text: "", started_at: 0, ended_at: null };

type GroupRowProps = { chat_id: string; step: WorkStep; streaming: boolean; main_chat: boolean; tokens?: number };

const GroupRow = memo(({ chat_id, step, streaming, main_chat, tokens }: GroupRowProps) => {
  if (step.kind === "tool") {
    return <ToolRow chat_id={chat_id} step={step} main_chat={main_chat} />;
  }
  if (step.kind === "notice") {
    return <NoticeRow step={step} />;
  }
  if (step.kind === "steer") {
    return <MainMessageRow text={step.text} />;
  }
  return <ThoughtRow step={step} live={streaming} pending={step === pending_thought} tokens={tokens} />;
});

const web_only = (steps: WorkStep[]) => {
  const tools = work_tools(steps);
  return tools.length > 0 && tools.every((step) => step.name === "web_search");
};

type GroupRowsProps = { chat_id: string; steps: WorkStep[]; streaming: boolean; main_chat: boolean; waiting: boolean; tokens?: number };

const GroupRows = ({ chat_id, steps, streaming, main_chat, waiting, tokens }: GroupRowsProps) => {
  const { scroller, content } = use_pinned_bottom(streaming);
  const shown = steps.filter(shown_step);
  const rows = waiting ? [...shown, pending_thought] : shown;
  return (
    <div ref={scroller} className="work-group-scroll">
      <div ref={content} className="work-group-body">
        {rows.map((step, index) => (
          <GroupRow key={row_key(rows, index)} chat_id={chat_id} step={step} streaming={streaming} main_chat={main_chat} tokens={step === pending_thought ? tokens : undefined} />
        ))}
      </div>
    </div>
  );
};

type StepGroupProps = { chat_id: string; steps: WorkStep[]; streaming: boolean; pending: boolean; tokens?: number; run?: RunRef };

const StepGroup = ({ chat_id, steps, streaming, pending, tokens, run }: StepGroupProps) => {
  const t = use_t();
  const [chosen, set_chosen] = useState<boolean | null>(null);
  const web = web_only(steps);
  const open = chosen ?? web;
  const [seen, set_seen] = useState(open);
  if (open && !seen) {
    set_seen(true);
  }
  const live = use_live_workflow(steps);
  const latest = group_head(t, steps, streaming, pending, live);
  const head = use_held_label(latest.key, latest);
  const running = head.kind !== "done";
  const reviewing = head.kind === "review";
  const settled = open_head(t, steps);
  const progress = open && running ? settled : null;
  const thought = streaming ? live_thought(steps) : null;
  const waiting = pending || (thought !== null && !shown_step(thought));
  const shown = progress ?? head;
  const working = shown.kind !== "done";
  const label_ref = useRef<HTMLSpanElement>(null);
  const fitted = use_fitted_phrases(label_ref, shown.kind === "done" ? shown.phrases : [], t("tools.combine_more"));
  return (
    <div className="work-group" data-open={open} data-web={web || undefined} data-live={streaming || undefined} data-running={running || undefined} data-review={reviewing || undefined}>
      <button type="button" className="work-group-head" aria-expanded={open} onClick={() => set_chosen(!open)}>
        <span className="tool-row-icon">
          <LabelMorph morph_key={running ? "spinner" : "icon"}>{running ? <DotSpinner /> : <GroupIcon steps={steps} />}</LabelMorph>
        </span>
        {(shown.kind === "review" || shown.label !== "") && (
          <span ref={label_ref} className={class_names("tool-row-label", working && shown.kind !== "review" && "is-working")}>
            <LabelMorph morph_key={shown.kind === "review" ? shown.key : `${working}:${shown.label}`}>
              {shown.kind === "review" ? <ReviewingLabel step={shown.step} /> : <WorkingLetters text={shown.kind === "done" && shown.phrases.length > 1 ? fitted : shown.label} active={working} />}
            </LabelMorph>
            {shown.kind === "thinking" && waiting && <ThinkingTokens tokens={tokens} />}
          </span>
        )}
        {shown.kind === "done" && <DeniedCount denied={shown.denied} />}
        <ChevronRightIcon className="tool-row-chevron" />
      </button>
      <CollapsibleBody open={open}>
        {seen && <GroupRows chat_id={chat_id} steps={steps} streaming={streaming} main_chat={run === undefined} waiting={waiting && settled !== null && Boolean(tokens)} tokens={tokens} />}
      </CollapsibleBody>
      <Approvals chat_id={chat_id} steps={work_tools(steps)} run={run} />
    </div>
  );
};

type WorkGroupProps = { chat_id: string; steps: WorkStep[]; streaming: boolean; tail: boolean; pending?: boolean; tokens?: number; run?: RunRef };

const WorkGroupView = ({ chat_id, steps, streaming, tail, pending = false, tokens, run }: WorkGroupProps) => {
  const single = steps.length === 1 ? steps[0] : undefined;
  if (single?.kind === "tool") {
    return <SingleStep chat_id={chat_id} step={single} streaming={streaming} tail={tail} run={run} />;
  }
  return <StepGroup chat_id={chat_id} steps={steps} streaming={streaming} pending={pending} tokens={tokens} run={run} />;
};

const same_steps = (left: WorkStep[], right: WorkStep[]) => left.length === right.length && left.every((step, index) => step === right[index]);

export const WorkGroup = memo(
  WorkGroupView,
  (previous, next) =>
    previous.chat_id === next.chat_id &&
    previous.streaming === next.streaming &&
    previous.tail === next.tail &&
    previous.pending === next.pending &&
    previous.tokens === next.tokens &&
    previous.run === next.run &&
    same_steps(previous.steps, next.steps),
);
