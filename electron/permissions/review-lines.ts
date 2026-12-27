import type { HumanDecision } from "../../shared/approval.ts";
import type { ReviewActor, ReviewRecord, ReviewStep } from "../../shared/review.ts";
import { call_shell, command_tools } from "../../shared/shell.ts";
import { head_tail } from "./review-budget.ts";
import { blocking_statuses, review_statuses, type ReviewStatus } from "./review-prompt.ts";
import { actor_label, visible_to } from "./script-retention.ts";

export type FeedSource = { records: ReviewRecord[]; decisions: HumanDecision[]; steps: ReviewStep[] };

export type FeedLine = {
  id: string;
  key: string;
  at: number;
  status: ReviewStatus;
  blocking: boolean;
  own_allow: boolean;
  tool: string;
  action: string;
  cwd: string;
  agent: string | null;
  record: ReviewRecord | null;
  fields: Record<string, unknown>;
};

export type TextClip = { action: number; reason: number; feedback: number };

export const short_clip: TextClip = { action: 500, reason: 300, feedback: 300 };

const decision_label = (decision: HumanDecision): string => {
  if (!decision.actor_id || decision.actor_id === "main") {
    return decision.actor || "main";
  }
  return actor_label({ id: decision.actor_id, name: decision.actor, kind: "agent" });
};

const dedupe = <T extends { id: string }>(entries: T[]): T[] => [...new Map(entries.map((entry) => [entry.id, entry])).values()];

const answer_status = (answer: HumanDecision): ReviewStatus => {
  if (answer.approved) {
    return review_statuses.approved;
  }
  return answer.expired ? review_statuses.unanswered : review_statuses.user_denied;
};

const record_status = (record: ReviewRecord, answer: HumanDecision | undefined, steps: ReviewStep[]): ReviewStatus => {
  if (record.verdict === "allow") {
    return record.granted ? review_statuses.granted : review_statuses.allowed;
  }
  if (record.verdict === "deny") {
    return record.source === "floor" ? review_statuses.blocked : review_statuses.review_denied;
  }
  if (answer) {
    return answer_status(answer);
  }
  const waiting = steps.some((step) => step.status === "awaiting_approval" && step.reviews?.some((entry) => entry.id === record.id));
  return waiting ? review_statuses.waiting : review_statuses.unanswered;
};

const spoke_since = (mark: string | null, anchor: string | null): boolean => (anchor === null ? mark !== null : mark !== anchor);

export const decision_feed = (source: FeedSource, self: ReviewActor, mark: string | null, id_of: (key: string) => string): FeedLine[] => {
  const records = dedupe(source.records);
  const decisions = dedupe(source.decisions);
  const answers = new Map(decisions.flatMap((decision) => (decision.review_id ? [[decision.review_id, decision] as const] : [])));
  const merged = new Map(records.map((record) => [record.id, record]));
  const expired = new Map<string, string | null>();
  const human_anchor = (id: string | null) => id !== null && expired.has(id) ? expired.get(id) ?? null : id;
  for (const decision of decisions) {
    if (decision.expired) {
      const record = decision.review_id ? merged.get(decision.review_id) : null;
      const previous = decision.last_human_id === undefined ? record?.last_human_id ?? null : decision.last_human_id;
      expired.set(decision.id, human_anchor(previous));
    }
  }
  const items = [
    ...records.map((record) => ({ at: record.at, record, decision: answers.get(record.id) ?? null, line: true })),
    ...decisions.map((decision) => ({ at: decision.at, record: null, decision, line: !decision.review_id || !merged.has(decision.review_id) })),
  ];
  const numbered = items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => a.item.at - b.item.at || a.index - b.index)
    .map(({ item }) => ({ ...item, id: id_of(item.record?.id ?? item.decision?.id ?? "") }));
  const lines: FeedLine[] = [];
  for (const entry of numbered) {
    if (!entry.line) continue;
    const { record, decision } = entry;
    if (record && !visible_to(record, self)) continue;
    const status = record ? record_status(record, decision ?? undefined, source.steps) : decision ? answer_status(decision) : review_statuses.user_denied;
    const anchor = human_anchor(decision?.id ?? record?.last_human_id ?? null);
    const human_spoke_since = spoke_since(mark, anchor);
    const tool = record?.tool ?? decision?.tool ?? "";
    const action = record?.subject ?? decision?.subject ?? "";
    const cwd = record?.cwd ?? decision?.cwd ?? "";
    const own = record ? record.actor.id === self.id : (decision?.actor_id ?? "main") === self.id;
    const agent = own ? null : record ? actor_label(record.actor) : decision ? decision_label(decision) : null;
    const reason = record?.reason ?? decision?.reason ?? "";
    const fields: Record<string, unknown> = {
      id: entry.id,
      by: record ? actor_label(record.actor) : decision ? decision_label(decision) : "main",
      tool,
      action,
      cwd,
      status,
      reason,
      ...(record?.rule ? { rule: record.rule } : {}),
      ...(decision?.feedback ? { feedback: decision.feedback } : {}),
      ...(decision?.approved && decision.grant === "prefix" && decision.grant_prefix ? { grant: "prefix", prefix: decision.grant_prefix } : {}),
      human_spoke_since,
    };
    lines.push({
      id: entry.id,
      key: record?.id ?? decision?.id ?? "",
      at: entry.at,
      status,
      blocking: !human_spoke_since && blocking_statuses.includes(status),
      own_allow: own && record?.verdict === "allow",
      tool,
      action,
      cwd,
      agent,
      record,
      fields,
    });
  }
  return lines;
};

export const feed_text = (line: FeedLine): string => JSON.stringify(line.fields);

export type ActionLine = { key: string; kind: "command" | "write" | "other"; full: string; text: string; path_only: string };

const write_chars = 4000;

const arg_chars = 600;

const command_chars = 300;

const group_names = (args: Record<string, unknown>): string =>
  Array.isArray(args.agents) ? args.agents.map((agent) => (typeof agent?.name === "string" ? agent.name : "?")).join(", ") : "";

const string_arg = (args: Record<string, unknown>): string => {
  const first = Object.values(args).find((value) => typeof value === "string");
  return typeof first === "string" ? first : JSON.stringify(args);
};

const in_flight = new Set(["running", "awaiting_approval", "queued"]);

const identity_args = new Map([
  ["deploy_agent", "name"],
  ["continue_agent", "agent_id"],
]);

const response_calls = (steps: ReviewStep[], current_call: string): ReviewStep[] => {
  if (!current_call) return [];
  const current = steps.findLast((step) => step.call_id === current_call && in_flight.has(step.status));
  if (!current) return [];
  if (current.response_id === undefined) {
    const calls = steps.filter((step) => step.response_id === undefined && step.call_id).map((step) => step.call_id);
    if (new Set(calls).size !== calls.length) return [current];
  }
  return steps.filter((step) => step.response_id === current.response_id && step.round === current.round && step.status !== "drafting");
};

const render_actions = (steps: ReviewStep[], feed: FeedLine[]): ActionLine[] => {
  const by_record = new Map(feed.flatMap((line) => (line.record ? [[line.record.id, line.id] as const] : [])));
  const writes = steps.filter((step) => step.name === "write_file" || step.name === "replace_in_file").slice(-10);
  return steps.map((step) => {
    const key = step.response_id === undefined ? step.id : `${step.response_id}:${step.id}`;
    if (command_tools.includes(step.name)) {
      const command = typeof step.args.command === "string" ? step.args.command : "";
      const last = step.reviews?.at(-1);
      const exit = step.view?.kind === "command" ? step.view.exit_code : null;
      const line = (shown: string) =>
        JSON.stringify({
          tool: step.name,
          ...(step.name === "start_background_task" && call_shell(step.name, step.args) === "bash" ? { shell: "bash" } : {}),
          command: shown,
          ...(last && by_record.has(last.id) ? { decision: by_record.get(last.id) } : {}),
          status: step.status,
          ...(exit === null ? {} : { exit }),
        });
      const text = line(command.length > command_chars ? `${command.slice(0, command_chars)}…` : command);
      return { key, kind: "command", full: line(command), text, path_only: text };
    }
    if (step.name === "write_file" || step.name === "replace_in_file") {
      const target = typeof step.args.path === "string" ? step.args.path : "";
      const body = step.name === "write_file" ? step.args.content : step.args.new_string;
      const content = typeof body === "string" ? body : "";
      const base = { tool: step.name, path: target, ...(step.name === "write_file" ? { chars: content.length } : {}), status: step.status };
      const path_only = JSON.stringify(base);
      const text = writes.includes(step) && content ? JSON.stringify({ ...base, text: head_tail(content, write_chars) }) : path_only;
      const full = content ? JSON.stringify({ ...base, text: content }) : path_only;
      return { key, kind: "write", full, text, path_only };
    }
    const arg = (step.name === "deploy_agents" && group_names(step.args)) || string_arg(step.args);
    const text = JSON.stringify({ tool: step.name, arg: arg.length > arg_chars ? `${arg.slice(0, arg_chars)}…` : arg, status: step.status });
    return { key, kind: "other", full: JSON.stringify({ tool: step.name, arg, status: step.status }), text, path_only: text };
  });
};

export const action_lines = (steps: ReviewStep[], feed: FeedLine[], current_call: string): ActionLine[] => {
  const batch = new Set(response_calls(steps, current_call));
  return render_actions(steps.filter((step) => !batch.has(step) && step.status !== "drafting" && step.status !== "queued"), feed);
};

const identity_first = (step: ReviewStep): ReviewStep => {
  const identity = identity_args.get(step.name);
  if (!identity || typeof step.args[identity] !== "string") return step;
  return { ...step, args: { [identity]: step.args[identity], ...step.args } };
};

export const parallel_actions = (steps: ReviewStep[], feed: FeedLine[], current_call: string): string[] => {
  const siblings = response_calls(steps, current_call).filter((step) => step.call_id !== current_call);
  return render_actions(siblings.map(identity_first), feed).map((line) => line.path_only);
};
