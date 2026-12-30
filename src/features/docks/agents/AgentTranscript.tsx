import { memo, useMemo } from "react";
import { Collapsible } from "../../../components/Collapsible.tsx";
import { Markdown } from "../../../components/Markdown.tsx";
import { Skeleton, SkeletonLines } from "../../../components/Skeleton.tsx";
import { use_t } from "../../../i18n/index.ts";
import { agent_messages_store, unread_messages, waiting_messages } from "../../../state/agent-messages.ts";
import type { RunRef, Transcript } from "../../../state/agents-reduce.ts";
import { build_blocks, shows_thinking, thinks_in_group, type Block } from "../../chat/assistant-blocks.ts";
import { ReasoningRow } from "../../chat/ReasoningRow.tsx";
import { MainMessageRow } from "../../chat/MainMessageRow.tsx";
import { CompactionRow, NoticeRow } from "../../chat/StepRows.tsx";
import { ErrorCard } from "../../chat/ErrorCard.tsx";
import { RetryBanner } from "../../chat/TurnStatus.tsx";
import { ThinkingTokens } from "../../tools/ThinkingTokens.tsx";
import { WorkGroup } from "../../tools/WorkGroup.tsx";
import { WorkingLetters } from "../../../components/WorkingLetters.tsx";
import { use_store } from "../../../state/use-store.ts";
import { AgentOwnMessage } from "./AgentOwnMessage.tsx";

export const TranscriptSkeleton = () => (
  <div className="agent-transcript" aria-busy="true">
    <div className="agent-skeleton-row">
      <Skeleton width={14} height={14} radius={5} />
      <Skeleton width={64} height={12} radius={9} />
    </div>
    {[46, 62].map((width, index) => (
      <div key={index} className="agent-skeleton-row">
        <Skeleton width={14} height={14} radius={5} />
        <Skeleton width={`${width}%`} height={12} radius={5} />
      </div>
    ))}
    <SkeletonLines widths={[94, 88, 71, 52]} height={13} className="agent-skeleton-text" />
    <div className="agent-skeleton-row">
      <Skeleton width={14} height={14} radius={5} />
      <Skeleton width="40%" height={12} radius={5} />
    </div>
  </div>
);

type BlockViewProps = { block: Block; chat_id: string; run: RunRef; streaming: boolean; tail: boolean; pending: boolean; tokens: number | undefined; last_seen: boolean };

const BlockView = ({ block, chat_id, run, streaming, tail, pending, tokens, last_seen }: BlockViewProps) => {
  switch (block.kind) {
    case "reasoning":
      return <ReasoningRow step={block.step} live={streaming} />;
    case "text":
      return <Markdown text={block.step.text} className="assistant-text" streaming={streaming && tail} />;
    case "work":
      return <WorkGroup chat_id={chat_id} run={run} steps={block.steps} streaming={streaming} tail={tail} pending={pending} tokens={tokens} />;
    case "plan":
    case "image":
    case "visual":
      return <WorkGroup chat_id={chat_id} run={run} steps={[block.step]} streaming={streaming} tail={tail} />;
    case "steer":
      return block.step.steer_id ? <AgentOwnMessage text={block.step.text} status={last_seen ? "seen" : null} /> : <MainMessageRow text={block.step.text} />;
    case "notice":
      return <NoticeRow step={block.step} />;
    case "compaction":
      return <CompactionRow step={block.step} />;
  }
};

const without_report_echo = (blocks: Block[], report: string): Block[] => {
  const last = blocks.at(-1);
  return report && last?.kind === "text" && last.step.text.trim() === report ? blocks.slice(0, -1) : blocks;
};

type AgentTranscriptProps = { transcript: Transcript; chat_id: string; report: string };

export const AgentTranscript = memo(({ transcript, chat_id, report }: AgentTranscriptProps) => {
  const t = use_t();
  const streaming = transcript.status === "streaming";
  const final_report = streaming ? "" : report.trim();
  const blocks = useMemo(() => without_report_echo(build_blocks(transcript.steps, true), final_report), [transcript.steps, final_report]);
  const run = useMemo(() => ({ agent_id: transcript.agent_id, run_id: transcript.run_id }), [transcript.agent_id, transcript.run_id]);
  const waiting = use_store(agent_messages_store, (state) => waiting_messages(state, transcript.run_id));
  const unread = useMemo(() => unread_messages(waiting, transcript.steps), [waiting, transcript.steps]);
  const last_seen = blocks.findLast((block) => block.kind === "steer" && block.step.steer_id)?.id;
  const grouped_thinking = thinks_in_group(streaming, transcript.retry !== null, blocks);
  const empty = !streaming && blocks.length === 0 && !final_report && !transcript.error;
  return (
    <div className="agent-transcript">
      {transcript.prompt && (
        <Collapsible header={t("agent.prompt")} className="agent-prompt">
          <div className="agent-prompt-body">
            <Markdown text={transcript.prompt} className="agent-prompt-markdown" />
          </div>
        </Collapsible>
      )}
      {blocks.map((block, index) => (
        <BlockView key={block.id} block={block} chat_id={chat_id} run={run} streaming={streaming} tail={index === blocks.length - 1} pending={grouped_thinking && index === blocks.length - 1} tokens={grouped_thinking && index === blocks.length - 1 ? transcript.thinking_tokens : undefined} last_seen={block.id === last_seen} />
      ))}
      {shows_thinking(streaming, transcript.retry !== null, blocks) && !grouped_thinking && (
        <div className="assistant-pending">
          <span className="is-working"><WorkingLetters text={t("chat.thinking")} /></span>
          <ThinkingTokens tokens={transcript.thinking_tokens} />
        </div>
      )}
      {unread.map((message, index) => {
        const failed = message.failed || !streaming;
        const status = failed ? "failed" : index === unread.length - 1 ? "sent" : null;
        return <AgentOwnMessage key={message.steer_id} text={message.text} status={status} entering />;
      })}
      {transcript.retry && <RetryBanner retry={transcript.retry} />}
      {transcript.error && <ErrorCard error={transcript.error} />}
      {empty && <p className="agent-transcript-empty">{t("agent.no_transcript")}</p>}
      {final_report && (
        <section className="agent-report enter-fade-up">
          <h3 className="agent-section-label section-label">{t("agent.report")}</h3>
          <Markdown text={final_report} className="assistant-text" />
        </section>
      )}
    </div>
  );
});
