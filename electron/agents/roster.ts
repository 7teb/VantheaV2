import path from "node:path";
import type { Step } from "../../shared/chat.ts";
import { agent_label } from "../../shared/peer-notes.ts";
import { path_key } from "../storage/paths.ts";
import type { HeldEntry } from "./inbox.ts";
import { live_run, type LiveRun } from "./live.ts";
import { view_paths } from "./peer-steps.ts";
import { questions_asked_by, questions_asked_to, type OpenQuestion } from "./questions.ts";
import { current_run, type AgentRecord, type RunRecord } from "./records.ts";
import { chat_agents } from "./store.ts";
import { lead_entry, line_mark, overlap_route, roster_head, roster_view } from "./team-roster.ts";

export type RosterEntry = {
  agent: AgentRecord;
  run: RunRecord | null;
  running: boolean;
  written: string[];
  read: string[];
  questions: OpenQuestion[];
};

type Paths = { scope: string[]; written: string[]; written_keys: Set<string>; read_keys: Set<string> };

const pad = (value: number) => String(value).padStart(2, "0");

export const clock = (at: number): string => {
  const date = new Date(at);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const minutes_since = (at: number, now: number) => Math.max(0, Math.round((now - at) / 60_000));

export const topic_key = (topic: string): string => topic.trim().replace(/\s+/g, " ").toLowerCase();

export const same_topic = (a: AgentRecord, b: AgentRecord): boolean => topic_key(a.topic) !== "" && topic_key(a.topic) === topic_key(b.topic);

export const speed_text = (agent: Pick<AgentRecord, "model" | "fast">): string => (agent.fast ? `${agent.model} on Fast` : agent.model);

export const label_of = (agent: Pick<AgentRecord, "name" | "agent_id">): string => agent_label(agent.name, agent.agent_id);

export const profile_text = (agent: Pick<AgentRecord, "profile" | "without_tools">): string =>
  agent.without_tools.length ? `${agent.profile} (without ${agent.without_tools.join(", ")})` : agent.profile;

const steps_of = (run: RunRecord | null): Step[] => (run?.status === "running" ? (live_run(run.run_id)?.transcript.steps ?? []) : []);

export const roster_entries = (chat_id: string): RosterEntry[] =>
  chat_agents(chat_id)
    .toSorted((a, b) => a.created_at.localeCompare(b.created_at))
    .map((agent) => {
      const run = current_run(agent);
      const steps = steps_of(run);
      return { agent, run, running: run?.status === "running", written: view_paths(steps, "edit"), read: view_paths(steps, "read"), questions: questions_asked_by(agent.agent_id) };
    });

export const question_line = (question: OpenQuestion): string =>
  `to ${agent_label(question.to_name, question.to_id)} about ${question.about} since ${clock(question.at)} (${question.message_id})`;

type Line = { label: string; part: string; member: boolean };

const held_line = (entry: HeldEntry, member: boolean): string => {
  if (entry.from === "main") {
    return member ? "an instruction from its lead that it had not read when the app closed" : "an instruction from the main agent that it had not read when the app closed";
  }
  return `${entry.type} ${entry.message_id} from ${agent_label(entry.sender_name, entry.sender_id)} about ${entry.about}`;
};

const held_text = (agent: AgentRecord, member = false): string =>
  agent.held.length ? `kept for its next run: ${agent.held.map((entry) => held_line(entry, member)).join("; ")} (continue_agent delivers them)` : "";

const task_of = (entry: RosterEntry) => entry.agent.description || entry.run?.prompt.split("\n")[0]?.trim() || "no task text";

const line_of = (all: RosterEntry[], self_id: string | null, entry: RosterEntry): Line => ({ ...line_mark(all, self_id, entry), member: lead_entry(all, entry.agent) !== null });

const running_line = (entry: RosterEntry, self: AgentRecord | null, now: number, line: Line): string => {
  const { agent } = entry;
  const started = Date.parse(entry.run?.started_at ?? "") || now;
  const own = self?.agent_id === agent.agent_id;
  const parts = [
    `${line.label}${own ? " (you)" : ""}`,
    `topic ${agent.topic || "none"}${self && !own && same_topic(self, agent) ? " (same topic as you)" : ""}`,
    ...(line.part ? [line.part] : []),
    agent.scope.length ? `scope ${agent.scope.join(", ")}` : "no scope",
    `${profile_text(agent)}, model ${speed_text(agent)}`,
    `running since ${clock(started)} (${minutes_since(started, now)} min)`,
  ];
  const written = entry.written.length ? ` Wrote: ${entry.written.join(", ")}.` : "";
  const questions = entry.questions.length ? ` Open questions: ${entry.questions.map(question_line).join("; ")}.` : "";
  const held = held_text(agent, line.member);
  return `${parts.join(", ")}. Task: ${task_of(entry)}.${written}${questions}${held ? ` Messages ${held}.` : ""}`;
};

const ended_line = (entry: RosterEntry, line: Line, now: number | null = null): string => {
  const ended = Date.parse(entry.run?.ended_at ?? "");
  const status = entry.run?.status ?? "not started";
  const held = held_text(entry.agent, line.member);
  const limited = entry.agent.without_tools.length || entry.agent.profile === "lead" ? `, ${profile_text(entry.agent)}` : "";
  const age = now === null ? "" : ` (${minutes_since(ended, now)} min ago)`;
  const part = line.part ? `, ${line.part}` : "";
  return `${line.label}, topic ${entry.agent.topic || "none"}${limited}${part}, ${status}${Number.isFinite(ended) ? ` at ${clock(ended)}${age}` : ""}${held ? `, ${held}` : ""}`;
};

export const roster_text = (all: RosterEntry[], self_id: string | null, now = Date.now()): string => {
  const self = all.find((entry) => entry.agent.agent_id === self_id)?.agent ?? null;
  const entry_line = (entry: RosterEntry) => (entry.running ? running_line(entry, self, now, line_of(all, self_id, entry)) : ended_line(entry, line_of(all, self_id, entry), now));
  const lines = roster_view(all, self_id).map((entry) => `- ${entry_line(entry)}`);
  return [roster_head(all, self_id, clock(now)), ...(lines.length ? lines : ["- no sub-agents yet"])].join("\n");
};

export const roster_facts = (chat_id: string, self_id: string | null): string => {
  const entries = roster_entries(chat_id);
  if (!entries.length) {
    return "";
  }
  const incoming = self_id ? questions_asked_to(self_id) : [];
  const asked = incoming.map((question) => `from ${agent_label(question.asker_name, question.asker_id)} about ${question.about} (${question.message_id})`);
  return [roster_text(entries, self_id), ...(asked.length ? [`Questions to you that are still open, answer each with message_peer type answer and its in_reply_to id: ${asked.join("; ")}.`] : [])].join("\n");
};

const seen_value = (entry: RosterEntry) => `${entry.run?.run_id ?? ""}:${entry.run?.status ?? "none"}`;

const change_line = (entry: RosterEntry, before: string | undefined, self: AgentRecord | null, now: number, line: Line): string => {
  if (entry.running) {
    return `${before === undefined ? "New" : "Running again"}: ${running_line(entry, self, now, line)}`;
  }
  return `${before === undefined ? "New and already ended" : "Ended"}: ${ended_line(entry, line)}. get_agent_status with agent_id ${entry.agent.agent_id} gives its report.`;
};

export const roster_delta = (live: LiveRun, all: RosterEntry[], now = Date.now()): string | null => {
  const entries = roster_view(all, live.agent_id);
  const self = entries.find((entry) => entry.agent.agent_id === live.agent_id)?.agent ?? null;
  const first = live.roster_seen.size === 0;
  const lines: string[] = [];
  for (const entry of entries) {
    const id = entry.agent.agent_id;
    const value = seen_value(entry);
    const before = live.roster_seen.get(id);
    live.roster_seen.set(id, value);
    if (!first && before !== value && id !== live.agent_id) {
      lines.push(`- ${change_line(entry, before, self, now, line_of(all, live.agent_id, entry))}`);
    }
  }
  if (first) {
    return roster_text(all, live.agent_id, now);
  }
  return lines.length ? [`Agents of this chat that started or ended since your last round (${clock(now)}):`, ...lines].join("\n") : null;
};

const in_project = (key: string) => !path.isAbsolute(key) && key !== ".." && !key.startsWith("../");

const inside = (file: string, scope: string) => {
  const [file_key, scope_key] = [path_key(file), path_key(scope)];
  if (scope_key === ".") {
    return in_project(file_key);
  }
  return file_key === scope_key || file_key.startsWith(`${scope_key}/`);
};

const narrower_scope = (a: string, b: string): string | null => {
  if (inside(a, b)) {
    return a;
  }
  return inside(b, a) ? b : null;
};

const paths_of = (entry: RosterEntry): Paths => ({
  scope: entry.agent.scope,
  written: entry.written,
  written_keys: new Set(entry.written.map(path_key)),
  read_keys: new Set(entry.read.map(path_key)),
});

type Voice = { own: string | null; peer: string };

const relation_text = {
  shared_scope: (path: string, voice: Voice) => (voice.own ? `both have ${path} in their scope` : `both of you have ${path} in your scope`),
  wrote_in_peer_scope: (path: string, voice: Voice) => `${voice.own ?? "you"} wrote ${path}, which is in the scope of ${voice.peer}`,
  both_wrote: (path: string, voice: Voice) => `${voice.own ?? "you"} and ${voice.peer} both wrote ${path}`,
  wrote_peer_read: (path: string, voice: Voice) => `${voice.own ?? "you"} wrote ${path}, which ${voice.peer} read`,
  peer_wrote_in_scope: (path: string, voice: Voice) => `${voice.peer} wrote ${path}, which is in ${voice.own ? `the scope of ${voice.own}` : "your scope"}`,
  peer_wrote_read: (path: string, voice: Voice) => `${voice.peer} wrote ${path}, which ${voice.own ?? "you"} read`,
};

type Relation = { kind: keyof typeof relation_text; path: string };

const relations = (own: Paths, peer: Paths): Map<string, Relation> => {
  const found = new Map<string, Relation>();
  const add = (path: string, kind: Relation["kind"]) => {
    const key = path_key(path);
    if (!found.has(key)) {
      found.set(key, { kind, path });
    }
  };
  for (const mine of own.scope) {
    for (const theirs of peer.scope) {
      const narrower = narrower_scope(mine, theirs);
      if (narrower) {
        add(narrower, "shared_scope");
      }
    }
  }
  for (const file of own.written) {
    if (peer.scope.some((scope) => inside(file, scope))) {
      add(file, "wrote_in_peer_scope");
    } else if (peer.written_keys.has(path_key(file))) {
      add(file, "both_wrote");
    } else if (peer.read_keys.has(path_key(file))) {
      add(file, "wrote_peer_read");
    }
  }
  for (const file of peer.written) {
    if (own.scope.some((scope) => inside(file, scope))) {
      add(file, "peer_wrote_in_scope");
    } else if (own.read_keys.has(path_key(file))) {
      add(file, "peer_wrote_read");
    }
  }
  return found;
};

const relation_list = (fresh: Relation[], voice: Voice) => fresh.map((relation) => relation_text[relation.kind](relation.path, voice)).join("; ");

export type OverlapNote = { text: string; digest: string | null };

export const overlap_notes = (live: LiveRun, entries: RosterEntry[]): OverlapNote[] => {
  const own = entries.find((entry) => entry.agent.agent_id === live.agent_id);
  if (!own) {
    return [];
  }
  const own_paths = paths_of(own);
  return entries.flatMap((peer) => {
    if (!peer.running || peer.agent.agent_id === own.agent.agent_id) {
      return [];
    }
    const name = label_of(peer.agent);
    const fresh = [...relations(own_paths, paths_of(peer))].filter(([path]) => !live.overlaps_seen.has(`${peer.agent.agent_id}|${path}`));
    if (!fresh.length) {
      return [];
    }
    for (const [path] of fresh) {
      live.overlaps_seen.add(`${peer.agent.agent_id}|${path}`);
    }
    const found = fresh.map(([, relation]) => relation);
    const topic = `topic ${peer.agent.topic || "none"}${same_topic(own.agent, peer.agent) ? ", same topic as you" : ""}`;
    const route = overlap_route(entries, own, peer, relation_list(found, { own: label_of(own.agent), peer: name }));
    return [{ text: `Overlap with ${name} (${topic}): ${relation_list(found, { own: null, peer: name })}. ${route.tail}`, digest: route.digest }];
  });
};

export const overlaps = (live: LiveRun, entries: RosterEntry[]): string[] => overlap_notes(live, entries).map((note) => note.text);
