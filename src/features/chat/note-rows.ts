import type { UserMessage } from "../../../shared/chat.ts";
import { parse_workflow_notice, split_workflow_notices, type WorkflowNote } from "../../../shared/workflow-notes.ts";
import type { TurnSegment } from "../../state/turn-groups.ts";
import type { ChatRow } from "./quiet-runs.ts";

type RowLead = "note" | "other" | "none";

export const workflow_notes_of = (message: UserMessage): WorkflowNote[] =>
  message.origin === "workflow" ? split_workflow_notices(message.text).flatMap((text) => parse_workflow_notice(text) ?? []) : [];

const row_lead = (row: ChatRow, summary_after: string | null): RowLead => {
  if (row.kind === "quiet" || row.segment.kind === "turn") {
    return "other";
  }
  const { message } = row.segment;
  if (message.origin === "background") {
    return summary_after === message.id ? "other" : "none";
  }
  if (message.origin === "agent_report" || message.origin === "agent_update" || workflow_notes_of(message).length > 0) {
    return "note";
  }
  return "other";
};

export const turns_before_note = (rows: ChatRow[], summary_after: string | null): ReadonlySet<TurnSegment> => {
  const turns = new Set<TurnSegment>();
  let next: RowLead = "other";
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index] as ChatRow;
    if (next === "note" && row.kind === "segment" && row.segment.kind === "turn") {
      turns.add(row.segment);
    }
    const lead = row_lead(row, summary_after);
    if (lead !== "none") {
      next = lead;
    }
  }
  return turns;
};
