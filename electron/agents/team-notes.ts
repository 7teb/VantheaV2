import { report_notice_text } from "../../shared/agent-notes.ts";
import type { TurnNote } from "../turn/session.ts";
import type { AgentReport } from "./reports.ts";

const report_intro =
  "[Internal app event, not a user message. A member of your team finished. The app saved its complete report. Read all of it with get_agent_status and this member's agent_id before you use its findings or write your own report: it returns the report text in pages and names the report_from value for the next page. If you end your run without having read it, say so in your report and say why. This notification needs no acknowledgment. If other members are still running and you have nothing useful to do, end the response with one short sentence that says what you are still waiting for.]";

const digest_intro =
  "[Internal app event, not a user message and not a task. A short line about your team: a message between members or an overlap with an agent outside your team. get_agent_status shows the full texts. It needs no reply and no action unless it changes your plan.]";

const report_body = (report: AgentReport): string =>
  [
    `Agent ID: ${report.agent_id}`,
    `Run ID: ${report.run_id}`,
    `Model stop reason: ${report.stop_reason}`,
    `Report file: ${report.report_path ?? "unavailable"}${report.report_error ? `\nReport file error: ${report.report_error}` : ""}`,
  ].join("\n");

export const team_report_note = (report: AgentReport, seconds: number): TurnNote => {
  const text = report_notice_text(report.name, report.agent_id, report.status, seconds, report_body(report));
  return { kind: "notice", notice: "agent_report", text, content: `${report_intro}\n\n${text}` };
};

export const team_digest_note = (text: string): TurnNote => ({ kind: "notice", notice: "peer_digest", text, content: `${digest_intro}\n\n${text}` });
