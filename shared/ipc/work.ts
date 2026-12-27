import type { ApprovalDecision, PendingApprovalRequest } from "../approval.ts";
import type { AssistantMessage } from "../chat.ts";
import type { AgentEvent } from "../events.ts";
import type { ShellKind } from "../shell.ts";
import { emit, invoke } from "./channel.ts";

export type AgentProfile = "explore" | "worker" | "lead";

export type AgentRunStatus = "running" | "completed" | "failed" | "cancelled" | "interrupted";

export type AgentRunSummary = {
  run_id: string;
  prompt: string;
  status: AgentRunStatus;
  started_at: string;
  ended_at: string | null;
  report: string;
  open_questions: number;
};

export type AgentWorkflowLink = { run_id: string; index: number };

export type AgentSummary = {
  agent_id: string;
  chat_id: string;
  name: string;
  description: string;
  topic: string;
  model: string;
  effort: string;
  profile: AgentProfile;
  without_tools: string[];
  fast?: true;
  runs: AgentRunSummary[];
  workflow?: AgentWorkflowLink;
  lead_id?: string;
};

export type AgentRun = AgentRunSummary &
  Pick<AssistantMessage, "steps" | "retry" | "error" | "context" | "last_seq"> & { agent_id: string; name: string };

export type AgentApproval = { agent_id: string; run_id: string; call_id: string; name: string; lead_name?: string; request: PendingApprovalRequest };

export type AgentApprovals = { chat_id: string; approvals: AgentApproval[] };

export type BackgroundStatus = "running" | "completed" | "failed" | "cancelled" | "interrupted";

export type BackgroundTask = {
  id: string;
  chat_id: string;
  name: string;
  command: string;
  shell: ShellKind;
  cwd: string;
  status: BackgroundStatus;
  exit_code: number | null;
  started_at: string;
  ended_at: string | null;
  output_tail: string;
};

export type CommandHandoff = { status: "moved"; task_id: string } | { status: "finished" } | { status: "full" };

export const work_channels = {
  "agents:list": invoke<[chat_id: string], AgentSummary[]>(),
  "agents:run": invoke<[agent_id: string, run_id: string], AgentRun | null>(),
  "agents:message": invoke<[agent_id: string, run_id: string, text: string, steer_id: string], boolean>(),
  "agents:cancel": invoke<[agent_id: string], void>(),
  "agents:approve": invoke<[agent_id: string, run_id: string, request_id: string, decision: ApprovalDecision], boolean>(),
  "agents:hold_approval": invoke<[agent_id: string, run_id: string, request_id: string], boolean>(),
  "agents:approvals": invoke<[chat_id: string], AgentApprovals>(),
  "agents:approvals_changed": emit<AgentApprovals>(),
  "agents:changed": emit<AgentSummary>(),
  "agent:event": emit<AgentEvent>(),
  "background:list": invoke<[chat_id: string], BackgroundTask[]>(),
  "background:cancel": invoke<[task_id: string], void>(),
  "background:clear": invoke<[chat_id: string], void>(),
  "background:adopt_command": invoke<[chat_id: string, call_id: string], CommandHandoff>(),
  "background:changed": emit<BackgroundTask>(),
} as const;
