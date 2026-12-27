import { memo, useState, type CSSProperties } from "react";
import { parse_agent_notice } from "../../../shared/agent-notes.ts";
import { parse_hook_notice } from "../../../shared/hook-notes.ts";
import { holds_peer_alert, parse_peer_alerts, parse_peer_ended, parse_peer_notice } from "../../../shared/peer-notes.ts";
import { parse_workflow_notice } from "../../../shared/workflow-notes.ts";
import type { CompactionStep, NoticeKind, NoticeStep, SteerStep } from "../../../shared/chat.ts";
import { InfoIcon, TextSelectIcon } from "../../components/icons.tsx";
import { use_clock } from "../../components/use-clock.ts";
import { use_t } from "../../i18n/index.ts";
import type { MessageKey, Translate } from "../../i18n/translate.ts";
import { AgentNoteRow } from "./AgentNoteRow.tsx";
import { compaction_text, compaction_wait_text, slow_notice_delay } from "./compaction-line.ts";
import { HookNoteRow } from "./HookNoteRow.tsx";
import { PeerMessageRow } from "./PeerMessageRow.tsx";
import { UserAttachments } from "./UserAttachments.tsx";
import { WorkflowNoteRow } from "./WorkflowNoteRow.tsx";
import { WorkingLetters } from "../../components/WorkingLetters.tsx";
import "./UserMessage.css";

export const SteerRow = memo(({ step }: { step: SteerStep }) => (
  <div className="user-message steer-message enter-fade-up">
    {step.attachments?.length ? <UserAttachments attachments={step.attachments} /> : null}
    {step.text && <div className="user-bubble inset-surface">{step.text}</div>}
  </div>
));

const notice_titles: Record<Exclude<NoticeKind, "peer_status">, MessageKey> = {
  agent_report: "chat.notice_agent_report",
  agent_update: "chat.notice_agent_update",
  update_reminder: "chat.notice_update_reminder",
  plan_blocked: "chat.notice_plan_blocked",
  output_limit: "chat.notice_output_limit",
  todos_carried: "chat.notice_todos_carried",
  model_switch: "chat.notice_model_switch",
  context_trimmed: "chat.notice_context_trimmed",
  agent_roster: "chat.notice_agent_roster",
  peer_message: "chat.notice_peer_message",
  peer_digest: "chat.notice_peer_digest",
  workflow_result: "chat.notice_workflow_result",
  background_task: "chat.notice_background_task",
  hook: "hooks.body_output",
  scheduled_run: "chat.notice_scheduled_run",
};

const notice_text = (t: Translate, step: NoticeStep): string | null => {
  if (step.notice !== "peer_status") {
    return t(notice_titles[step.notice]);
  }
  const ended = parse_peer_ended(step.text);
  return ended ? t(ended.open === "message" ? "chat.peer_message_unread" : "chat.peer_question_open", { x: ended.name }) : null;
};

const agent_note_of = (step: NoticeStep) => {
  if (step.notice !== "agent_report" && step.notice !== "agent_update") {
    return null;
  }
  return parse_agent_notice(step.text) ?? parse_peer_alerts(step.text)[0] ?? null;
};

export const NoticeRow = memo(({ step }: { step: NoticeStep }) => {
  const t = use_t();
  const note = agent_note_of(step);
  if (note) {
    return <AgentNoteRow note={note} />;
  }
  if (step.notice === "agent_update" && holds_peer_alert(step.text)) {
    return null;
  }
  const peer = step.notice === "peer_message" ? parse_peer_notice(step.text) : null;
  if (peer) {
    return <PeerMessageRow message={peer} />;
  }
  const workflow = step.notice === "workflow_result" ? parse_workflow_notice(step.text) : null;
  if (workflow) {
    return <WorkflowNoteRow note={workflow} />;
  }
  const hook = step.notice === "hook" ? parse_hook_notice(step.text) : null;
  if (hook) {
    return <HookNoteRow note={hook} />;
  }
  const text = notice_text(t, step);
  if (!text) {
    return null;
  }
  return (
    <div className="notice-row enter-fade-up" data-notice={step.notice}>
      <InfoIcon />
      <div className="notice-row-text">
        <span>{text}</span>
      </div>
    </div>
  );
});

const SlowNotice = ({ step }: { step: CompactionStep }) => {
  const t = use_t();
  const [delay] = useState(() => slow_notice_delay(step, Date.now()));
  return <span className="delayed-reveal" style={{ "--reveal-delay": `${delay}ms` } as CSSProperties}> · {t("context.compacting_slow")}</span>;
};

const WaitDetail = ({ step }: { step: CompactionStep }) => {
  const t = use_t();
  const now = use_clock(true);
  return <span className="compaction-detail">{compaction_wait_text(t, step, now)}</span>;
};

export const CompactionRow = memo(({ step }: { step: CompactionStep }) => {
  const t = use_t();
  const text = compaction_text(t, step);
  const live = step.status === "running" || step.status === "waiting";
  return (
    <div className="compaction-row enter-fade-up" data-status={step.status}>
      <TextSelectIcon />
      {live ? (
        <span className="compaction-text is-working">
          <WorkingLetters text={text} />
          {step.status === "running" && <SlowNotice step={step} />}
        </span>
      ) : (
        <span className="compaction-text">{text}</span>
      )}
      {step.status === "waiting" && <WaitDetail step={step} />}
    </div>
  );
});
