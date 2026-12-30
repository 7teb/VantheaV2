import type { HumanDecision, PendingApprovalRequest } from "./approval.ts";
import type { HookRun } from "./hook-notes.ts";
import type { ModelChoice } from "./models.ts";
import type { QuestionStates } from "./questions.ts";
import type { ReviewRecord } from "./review.ts";
import type { ToolFailure } from "./tool-failure.ts";
import type { ToolView } from "./tool-view.ts";

export type PermissionMode = "ask" | "auto" | "full";

export const permission_modes: readonly PermissionMode[] = ["ask", "auto", "full"];

export type AttachmentModel = { id: string; width: number; height: number };

export type Attachment = {
  id: string;
  kind: "image" | "file";
  name: string;
  mime: string;
  size: number;
  vision_note: string | null;
  width?: number;
  height?: number;
  model?: AttachmentModel;
  source_path?: string;
};

export type UserOrigin = "user" | "plan_accept" | "undo" | "init" | "git_init" | "review" | "continue" | "background" | "agent_report" | "agent_update" | "workflow" | "scheduled" | "auto_resume";

export type CommandOrigin = Extract<UserOrigin, "init" | "git_init" | "review">;

export const command_origins: readonly CommandOrigin[] = ["init", "git_init", "review"];

export const human_origin = (origin: UserOrigin): boolean =>
  origin === "user" || origin === "plan_accept" || origin === "undo" || origin === "init" || origin === "git_init" || origin === "review";

export const instruction_origin = (origin: UserOrigin): boolean => human_origin(origin) || origin === "continue" || origin === "auto_resume";

export type UserMessage = {
  id: string;
  role: "user";
  text: string;
  attachments: Attachment[];
  origin: UserOrigin;
  command_arg?: string;
  plan_call_id?: string;
  created_at: string;
};

export type TurnStatus = "streaming" | "done" | "stopped" | "interrupted" | "failed" | "blocked";

export type ToolStatus = "drafting" | "queued" | "running" | "awaiting_approval" | "done" | "failed" | "denied" | "cancelled";

export type ToolProgress = {
  label: string;
  lines: number | null;
  output_tail: string | null;
  draft_text?: string;
  draft_path?: string;
  draft_old?: string;
  phase?: "review";
  can_background?: boolean;
};

export type TextStep = { id: string; round: number; kind: "text"; text: string };

export type ReasoningStep = {
  id: string;
  round: number;
  kind: "reasoning";
  text: string;
  started_at: number;
  ended_at: number | null;
  status_line?: string;
};

export type StepImage = { id: string; label: string };

export type StepAudio = { id: string; label: string; seconds: number | null };

export type ToolStep = {
  id: string;
  round: number;
  kind: "tool";
  index: number;
  call_id: string;
  name: string;
  args: Record<string, unknown>;
  arguments?: string;
  status: ToolStatus;
  progress: ToolProgress | null;
  approval: PendingApprovalRequest | null;
  decisions?: HumanDecision[];
  reviews?: ReviewRecord[];
  view: ToolView | null;
  error: string | null;
  failure?: ToolFailure;
  result_text: string;
  images?: StepImage[];
  audio?: StepAudio[];
  hooks?: HookRun[];
  started_at: number | null;
  ended_at: number | null;
};

export type AssistantReference = { message_id: string; text: string };

export type SteerMessage = { id: string; text: string; at: number; attachments: Attachment[]; assistant_reference?: AssistantReference };

export type SteerStep = { id: string; round: number; kind: "steer"; text: string; at?: number; steer_id?: string; attachments?: Attachment[]; assistant_reference?: AssistantReference };

export type NoticeKind =
  | "agent_report"
  | "agent_update"
  | "update_reminder"
  | "plan_blocked"
  | "output_limit"
  | "todos_carried"
  | "model_switch"
  | "context_trimmed"
  | "agent_roster"
  | "peer_message"
  | "peer_status"
  | "peer_digest"
  | "workflow_result"
  | "background_task"
  | "hook"
  | "scheduled_run";

export type NoticeStep = { id: string; round: number; kind: "notice"; notice: NoticeKind; text: string };

export type CompactionSource = "auto" | "manual";

export type CompactionStatus = "running" | "waiting" | "done" | "failed" | "interrupted";

export type CompactionStep = {
  id: string;
  round: number;
  kind: "compaction";
  status: CompactionStatus;
  source?: CompactionSource;
  started_at?: number;
  attempt?: number;
  attempts?: number;
  error?: CompactionError;
  retry_at?: number;
};

export type Step = TextStep | ReasoningStep | ToolStep | SteerStep | NoticeStep | CompactionStep;

export type TurnErrorKind =
  | "rate_limited"
  | "provider_unavailable"
  | "unreachable"
  | "stream_interrupted"
  | "timeout"
  | "empty_answer"
  | "context_limit"
  | "policy"
  | "no_key"
  | "auth"
  | "access"
  | "credits"
  | "not_found"
  | "too_large"
  | "bad_request"
  | "unexplained"
  | "incomplete"
  | "app_closed"
  | "hook"
  | "internal"
  | "plan_auth"
  | "plan_limit"
  | "plan_blocked"
  | "plan_model"
  | "claude_auth"
  | "claude_limit"
  | "claude_blocked"
  | "claude_model"
  | "claude_process"
  | "claude_error";

export type TurnError = { kind: TurnErrorKind; message: string; resets_at?: string };

export type CompactionErrorKind = Exclude<TurnErrorKind, "hook"> | "empty_note" | "note_cut_off";

export type CompactionError = { kind: CompactionErrorKind; message: string };

export type RetryState = { attempt: number; max: number; reason: string; until: number };

export type ContextCalibration = { prompt_tokens: number; estimate: number };

export type ContextParts = { system: number; tools: number; messages: number };

export type ContextUsage = { used: number; limit: number; calibration?: ContextCalibration; floor?: number; parts?: ContextParts };

export const compact_fraction = 0.7;

export type RoundReasoning = { round: number; details: unknown[] };

export type MessageUsage = { prompt_tokens: number; completion_tokens: number; reasoning_tokens: number; cached_tokens: number; cache_write_tokens: number; rounds: number };

export type AssistantMessage = {
  id: string;
  role: "assistant";
  model: string;
  effort: string;
  major?: true;
  mode: PermissionMode;
  plan: boolean;
  created_at: string;
  ended_at: string | null;
  status: TurnStatus;
  steps: Step[];
  reasoning_details: RoundReasoning[];
  retry: RetryState | null;
  thinking_tokens?: number;
  error: TurnError | null;
  context: ContextUsage | null;
  usage?: MessageUsage;
  last_seq: number;
  quiet?: true;
};

export type Message = UserMessage | AssistantMessage;

export const own_send = (message: Message): boolean => message.role === "user" && instruction_origin(message.origin);

export const has_work = (message: Message): boolean => message.role === "assistant" && message.steps.some((step) => step.kind === "text" || step.kind === "tool");

export const manual_compaction_only = (message: AssistantMessage): boolean =>
  message.steps.length > 0 && message.steps.every((step) => step.kind === "compaction" && step.source === "manual");

export const user_steers = (message: AssistantMessage): string[] =>
  message.steps.flatMap((step) => (step.kind === "steer" && step.steer_id && step.text.trim() ? [step.text] : []));

export const message_attachments = (message: Message): Attachment[] =>
  message.role === "user" ? message.attachments : message.steps.flatMap((step) => (step.kind === "steer" ? (step.attachments ?? []) : []));

export type ChatSummary = { text: string; through_message_id: string; through_round?: number; facts?: string };

export type ChatWorktree = { path: string; prefix: string; branch: string; base: string; created_at: string };

export type AutoResume = { message_id: string; at: string };

export type ChatSuggestion = { message_id: string; text: string };

export type ChatMeta = {
  id: string;
  title: string;
  project_path: string;
  workspace: string;
  worktree?: ChatWorktree;
  choice?: ModelChoice;
  auto_resume?: AutoResume;
  suggestion?: ChatSuggestion;
  pinned: boolean;
  archived?: boolean;
  created_at: string;
  updated_at: string;
  message_count: number;
  streaming: boolean;
};

export type Chat = ChatMeta & {
  summary: ChatSummary | null;
  messages: Message[];
  questions: QuestionStates;
};

export type ChatSearchHit = { chat_id: string; title: string; project_path: string; snippet: string; updated_at: string; archived?: boolean };

export type Todo = { id: string; text: string; status: "pending" | "in_progress" | "done" };
