import { skips_unanswered, type PendingApprovalRequest } from "../../shared/approval.ts";
import type { TurnEvent } from "../../shared/events.ts";

export type Chime = "finished" | "attention";

const countdown_stopped = (request: PendingApprovalRequest): boolean => skips_unanswered(request) && request.expires_at === undefined;

export const chime_for = (event: TurnEvent): Chime | null => {
  switch (event.type) {
    case "end":
      return event.quiet || event.status === "stopped" || event.error?.kind === "app_closed" ? null : "finished";
    case "tool_approval":
      return countdown_stopped(event.request) ? null : "attention";
    case "tool_end":
      return event.view?.kind === "questions" ? "attention" : null;
    default:
      return null;
  }
};
