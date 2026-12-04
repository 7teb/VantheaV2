import type { AgentRunStatus } from "../../shared/ipc/work.ts";
import { current_run, elapsed_seconds, type AgentRecord } from "./records.ts";
import { report_file } from "./report-file.ts";
import { label_of, profile_text } from "./roster.ts";
import { team_members } from "./team.ts";

type MemberState = Exclude<AgentRunStatus, "running"> | "still running" | "never started";

const state_order: readonly MemberState[] = ["completed", "failed", "cancelled", "interrupted", "still running", "never started"];

const state_of = (member: AgentRecord): MemberState => {
  const status = current_run(member)?.status;
  if (!status) {
    return "never started";
  }
  return status === "running" ? "still running" : status;
};

const member_line = (member: AgentRecord, with_paths: boolean): string => {
  const head = `${label_of(member)} (${member.agent_id}), ${profile_text(member)}`;
  const run = current_run(member);
  if (!run) {
    return `${head}, never started.`;
  }
  if (run.status === "running") {
    return `${head}, still running.`;
  }
  const ended = `${head}, ${run.status} after ${elapsed_seconds(run)}s.`;
  return with_paths ? `${ended} Report file: ${report_file(member.agent_id, run.run_id)}` : ended;
};

export const team_lines = (lead: AgentRecord, with_paths: boolean): string[] => team_members(lead).map((member) => member_line(member, with_paths));

const counts = (members: AgentRecord[]): string => {
  const states = members.map(state_of);
  return state_order.flatMap((state) => {
    const count = states.filter((entry) => entry === state).length;
    return count ? [`${count} ${state}`] : [];
  }).join(", ");
};

export const team_block = (lead: AgentRecord): string => {
  const members = team_members(lead);
  if (!members.length) {
    return "";
  }
  const running = members.some((member) => state_of(member) === "still running");
  return [
    `Team of ${label_of(lead)}: ${members.length} member(s) (${counts(members)}).`,
    ...team_lines(lead, true).map((line) => `- ${line}`),
    "A member's report file is read the same way as this report. get_agent_status with a member's agent_id gives its detail.",
    ...(running ? [`Reports of members that are still running are kept for this lead's next run; continue_agent with agent_id ${lead.agent_id} starts it, and cancel_agent with that id stops them.`] : []),
  ].join("\n");
};
