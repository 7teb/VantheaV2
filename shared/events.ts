import type { HumanDecision, PendingApprovalRequest } from "./approval.ts";
import type { HookRun } from "./hook-notes.ts";
import type { ReviewRecord } from "./review.ts";
import type {
  AssistantMessage,
  AssistantReference,
  Attachment,
  CompactionError,
  CompactionSource,
  CompactionStatus,
  ContextUsage,
  NoticeKind,
  StepAudio,
  StepImage,
  ToolProgress,
  TurnError,
  TurnStatus,
} from "./chat.ts";
import type { ToolFailure } from "./tool-failure.ts";
import type { ToolView } from "./tool-view.ts";

export type FinalStatus = Exclude<TurnStatus, "streaming">;

export type ToolEndStatus = "done" | "failed" | "denied" | "cancelled";

export type StreamEventBody =
  | { type: "text"; round: number; delta: string }
  | { type: "reasoning"; round: number; delta: string }
  | { type: "thinking_tokens"; round: number; tokens: number }
  | { type: "reasoning_status"; round: number; text: string }
  | { type: "reasoning_to_text"; round: number }
  | { type: "reasoning_details"; round: number; details: unknown[] }
  | { type: "retry"; round: number; attempt: number; max: number; reason: string; wait_ms: number }
  | { type: "response_cut"; round: number }
  | { type: "tool_draft"; round: number; index: number; name: string; lines: number | null; delta?: string; path?: string; old_text?: string }
  | { type: "tool_call"; round: number; index: number; call_id: string; name: string; args: Record<string, unknown>; arguments?: string }
  | { type: "tool_start"; call_id: string }
  | { type: "tool_progress"; call_id: string; progress: ToolProgress }
  | { type: "tool_approval"; call_id: string; request: PendingApprovalRequest }
  | { type: "tool_decision"; call_id: string; decision: HumanDecision }
  | { type: "tool_review"; call_id: string; review: ReviewRecord }
  | {
      type: "tool_end";
      call_id: string;
      status: ToolEndStatus;
      view: ToolView | null;
      error: string | null;
      failure?: ToolFailure;
      result_text: string;
      images?: StepImage[];
      audio?: StepAudio[];
      hooks?: HookRun[];
    }
  | { type: "steer"; round: number; text: string; pushed_at?: number; steer_id?: string; attachments?: Attachment[]; assistant_reference?: AssistantReference }
  | { type: "notice"; round: number; notice: NoticeKind; text: string; steer_id?: string }
  | {
      type: "compaction";
      round: number;
      status: Exclude<CompactionStatus, "interrupted">;
      source: CompactionSource;
      attempt?: number;
      attempts?: number;
      error?: CompactionError;
      wait_ms?: number;
    }
  | { type: "context"; usage: ContextUsage }
  | { type: "usage"; round: number; prompt_tokens: number; completion_tokens: number; reasoning_tokens: number; cached_tokens: number; cache_write_tokens: number }
  | { type: "end"; status: FinalStatus; error: TurnError | null; quiet?: true };

export type Sequenced = { seq: number; at: number };

export type TurnEvent = Sequenced & StreamEventBody & { chat_id: string; message_id: string };

export type AgentEvent = Sequenced & StreamEventBody & { agent_id: string; run_id: string };

export type TranscriptState = Pick<
  AssistantMessage,
  "status" | "steps" | "reasoning_details" | "retry" | "thinking_tokens" | "error" | "context" | "usage" | "last_seq" | "ended_at" | "quiet"
>;
