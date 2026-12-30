import { memo, useRef, useState, type ReactNode } from "react";
import { manual_compaction_only, type UserMessage } from "../../../shared/chat.ts";
import { is_quiet_answer, quiet_answer_prefix } from "../../../shared/scheduled.ts";
import { IconButton } from "../../components/Button.tsx";
import { ForkIcon, InfoIcon, RetryIcon } from "../../components/icons.tsx";
import { Markdown } from "../../components/Markdown.tsx";
import { CopyButton, type CopyHandle } from "../../components/MarkdownCopy.tsx";
import { use_t } from "../../i18n/index.ts";
import { edit_message, fork_chat, type ActionResult } from "../../state/chat-actions.ts";
import { shortcut_hint } from "../shell/shortcuts.ts";
import { use_shortcut_binding } from "../shell/use-shortcut-binding.ts";
import { ImageBody, ShownImagesBody } from "../tools/bodies-web.tsx";
import { ThinkingTokens } from "../tools/ThinkingTokens.tsx";
import { WorkGroup } from "../tools/WorkGroup.tsx";
import { answer_text, shows_thinking, thinks_in_group, type Block } from "./assistant-blocks.ts";
import { ComputerLiveNote } from "./ComputerLiveNote.tsx";
import { PlanCard } from "./PlanCard.tsx";
import { ReasoningRow } from "./ReasoningRow.tsx";
import { CompactionRow, NoticeRow, SteerRow } from "./StepRows.tsx";
import { FoldItem } from "./TurnFold.tsx";
import { foldable_block, type MemberFacts } from "./turn-shape.ts";
import { turn_info } from "./turn-info.ts";
import { error_looks, shown_kind } from "./error-looks.ts";
import { RetryBanner, TurnOutcome } from "./TurnStatus.tsx";
import { VisualBlock } from "./VisualBlock.tsx";
import { WorkingLetters } from "../../components/WorkingLetters.tsx";
import "./ScheduledRun.css";

type BlockViewProps = {
  block: Block;
  quiet: boolean;
  chat_id: string;
  message_id: string;
  streaming: boolean;
  tail: boolean;
  pending: boolean;
  tokens: number | undefined;
  can_accept: boolean;
  accepted: boolean;
};

const ImageStep = ({ block }: { block: Extract<Block, { kind: "image" }> }) => {
  if (block.view.kind === "shown_images") {
    return <ShownImagesBody view={block.view} step={block.step} />;
  }
  return (
    <div className="image-step">
      <ImageBody view={block.view} step={block.step} />
    </div>
  );
};

const QuietAnswer = () => {
  const t = use_t();
  return <p className="quiet-answer">{t("scheduled.no_new_activity")}</p>;
};

const quiet_text = (block: Block, quiet: boolean) => quiet && block.kind === "text" && is_quiet_answer(block.step.text);

const BlockView = ({ block, quiet, chat_id, message_id, streaming, tail, pending, tokens, can_accept, accepted }: BlockViewProps) => {
  switch (block.kind) {
    case "reasoning":
      return <ReasoningRow step={block.step} live={streaming} />;
    case "text":
      return quiet_text(block, quiet) ? <QuietAnswer /> : <Markdown text={block.step.text} className="assistant-text" streaming={streaming && tail} />;
    case "work":
      return <WorkGroup chat_id={chat_id} steps={block.steps} streaming={streaming} tail={tail} pending={pending} tokens={tokens} />;
    case "plan":
      return <PlanCard chat_id={chat_id} message_id={message_id} call_id={block.step.call_id} text={block.text} can_accept={can_accept} accepted={accepted} />;
    case "image":
      return <ImageStep block={block} />;
    case "visual":
      return <VisualBlock view={block.view} />;
    case "steer":
      return <SteerRow step={block.step} />;
    case "notice":
      return <NoticeRow step={block.step} />;
    case "compaction":
      return <CompactionRow step={block.step} />;
  }
};

type TurnBodyProps = {
  chat_id: string;
  facts: MemberFacts;
  folds: ReadonlySet<string>;
  folded: boolean;
  final: boolean;
  is_last: boolean;
  busy: boolean;
  last_plan: boolean;
  accepted_plan: string | null | undefined;
  file_card: ReactNode;
  turn_started_at: string;
  retry_from: UserMessage | null;
  scheduled_run: boolean;
  before_note: boolean;
};

const holds_marker = (block: Block | undefined): boolean => block?.kind === "text" && quiet_answer_prefix(block.step.text);

export const TurnBody = memo(({ chat_id, facts, folds, folded, final, is_last, busy, last_plan, accepted_plan, file_card, turn_started_at, retry_from, scheduled_run, before_note }: TurnBodyProps) => {
  const t = use_t();
  const { message } = facts;
  const streaming = message.status === "streaming";
  const blocks = scheduled_run && streaming && holds_marker(facts.blocks.at(-1)) ? facts.blocks.slice(0, -1) : facts.blocks;
  const grouped_thinking = thinks_in_group(streaming, message.retry !== null, blocks);
  const [action_error, set_action_error] = useState("");
  const settle = (result: ActionResult) => set_action_error(result.ok ? "" : result.error);
  const fork = async () => settle(await fork_chat(chat_id, message.id));
  const regenerate = async (source: UserMessage) => settle(await edit_message(chat_id, source.id, source.text));
  const quiet = message.quiet === true && message.status === "done";
  const actions_shown = final && !streaming && !before_note && !manual_compaction_only(message);
  const answer = actions_shown && !quiet ? answer_text(message) : "";
  const answer_copy = useRef<CopyHandle>(null);
  const copies_last = actions_shown && is_last && answer !== "";
  use_shortcut_binding("copy_answer", copies_last, () => {
    void answer_copy.current?.copy();
    return answer_copy.current !== null;
  });
  const in_card = blocks.length === 0 && message.error !== null && (message.status === "failed" || message.status === "blocked");
  const retry = actions_shown && retry_from && !busy ? () => void regenerate(retry_from) : undefined;
  const retry_in_card = in_card && message.status === "failed" && message.error !== null && error_looks[shown_kind(message.error)].action === "retry";
  const tools = actions_shown && (
    <div className="message-actions assistant-actions">
      {answer && <CopyButton ref={answer_copy} text={answer} label={t("chat.copy_answer")} hint={copies_last ? shortcut_hint("copy_answer", t) : undefined} />}
      {retry && !retry_in_card && (
        <IconButton label={t("chat.regenerate")} size="sm" onClick={retry}>
          <RetryIcon />
        </IconButton>
      )}
      <IconButton label={t("chat.fork")} size="sm" onClick={() => void fork()}>
        <ForkIcon />
      </IconButton>
      <IconButton label={turn_info(t, message, turn_started_at)} size="sm">
        <InfoIcon />
      </IconButton>
    </div>
  );
  const outcome = (
    <>
      {message.retry && <RetryBanner retry={message.retry} />}
      {!manual_compaction_only(message) && (
        <TurnOutcome
          chat_id={chat_id}
          message={message}
          has_content={blocks.length > 0}
          can_continue={is_last && !busy}
          can_resume={is_last && !busy && !scheduled_run}
          on_retry={retry_in_card ? retry : undefined}
          tools={in_card && tools}
        />
      )}
    </>
  );
  return (
    <>
      {blocks.map((block, index) => {
        const view = (
          <BlockView
            key={block.id}
            block={block}
            quiet={quiet}
            chat_id={chat_id}
            message_id={message.id}
            streaming={streaming}
            tail={index === blocks.length - 1}
            pending={grouped_thinking && index === blocks.length - 1}
            tokens={grouped_thinking && index === blocks.length - 1 ? message.thinking_tokens : undefined}
            can_accept={last_plan && !busy && accepted_plan === undefined}
            accepted={accepted_plan === null || (block.kind === "plan" && block.step.call_id === accepted_plan)}
          />
        );
        return foldable_block(block) ? (
          <FoldItem key={block.id} folded={folded && folds.has(block.id)} text={block.kind === "text" && !quiet_text(block, quiet)}>
            {view}
          </FoldItem>
        ) : (
          view
        );
      })}
      {shows_thinking(streaming, message.retry !== null, blocks) && !grouped_thinking && (
        <div className="assistant-pending">
          <span className="is-working"><WorkingLetters text={t("chat.thinking")} /></span>
          <ThinkingTokens tokens={message.thinking_tokens} />
        </div>
      )}
      {streaming && <ComputerLiveNote chat_id={chat_id} />}
      {final ? outcome : <FoldItem folded={folded}>{outcome}</FoldItem>}
      {final && file_card}
      {!in_card && tools}
      {action_error && <div className="inline-error">{action_error}</div>}
    </>
  );
});
