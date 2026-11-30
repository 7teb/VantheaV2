import type { WorkflowStatus } from "../../shared/workflow.ts";

export type WorkflowReport = { chat_id: string; run_id: string; name: string; status: WorkflowStatus; text: string; held: boolean };

export const workflow_note_content = (text: string): string =>
  `[Internal app event, not a user message. A workflow you started ended. Its status or error is below; a return value is saved in a result file whose contents have not been loaded into your context. Read the complete result file before using its findings or writing your final answer; if it remains unread, identify it and explain why. Use it to continue the work the workflow was for: check what the agents found before you present it, and do not rerun what it already covers. It needs no acknowledgment.]\n\n${text}`;
