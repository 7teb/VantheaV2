import fs from "node:fs/promises";
import path from "node:path";
import type { DiffLine } from "../../shared/tool-view.ts";
import { instruction_fallback } from "../chats/workspace.ts";
import { git_location, read_optional } from "../git/repo.ts";
import { line_diff } from "../project/diff.ts";
import { instruction_dirs } from "../prompts/project.ts";
import { error_code, error_text } from "../storage/coerce.ts";
import { path_key } from "../storage/paths.ts";
import { decode_text } from "../storage/text-codec.ts";
import { human_requests_of, type HumanRequest } from "./context.ts";
import { stat_optional } from "./source-read.ts";
import { run_git, type GitRunner } from "./target-facts.ts";
import { write_entry } from "./written-files.ts";

const instruction_names = ["AGENTS.md", "CLAUDE.md"] as const;

export type InstructionFile = { name: string; dir: string; text: string | null; size: number; mtime: number };

export type InstructionSnapshot = { anchor: string | null; number: number; after_restart: boolean; files: InstructionFile[] };

export type AgentEdits = { text: string; files: string[] };

type ChatSnapshots = { anchor: string | null; main_root: string; after_restart: boolean; roots: Map<string, InstructionSnapshot>; earlier: Map<string, InstructionSnapshot> };

const snapshots = new Map<string, ChatSnapshots>();

const process_started = Date.now();

export const is_instruction_file = (relative: string): boolean => instruction_names.some((name) => path_key(name) === path_key(relative));

const read_file = async (dir: string, name: string): Promise<InstructionFile | null> => {
  const file = path.join(dir, name);
  try {
    const [stat, bytes] = await Promise.all([fs.stat(file), fs.readFile(file)]);
    return { name, dir, text: decode_text(bytes).text, size: stat.size, mtime: stat.mtimeMs };
  } catch (error) {
    if (error_code(error) === "ENOENT") {
      return null;
    }
    console.warn(`[permissions] reading ${file} for the instruction snapshot failed: ${error_code(error) || String(error)}`);
    return { name, dir, text: null, size: -1, mtime: -1 };
  }
};

const resolve_file = async (dirs: string[], name: string): Promise<InstructionFile> => {
  for (const dir of dirs) {
    const file = await read_file(dir, name);
    if (file) {
      return file;
    }
  }
  return { name, dir: dirs[0] ?? "", text: null, size: -1, mtime: -1 };
};

const current_stat = async (dirs: string[], name: string): Promise<{ dir: string; size: number; mtime: number }> => {
  for (const dir of dirs) {
    const stat = await stat_optional(path.join(dir, name), "agent edits");
    if (stat) {
      return { dir, size: stat.size, mtime: stat.mtimeMs };
    }
  }
  return { dir: dirs[0] ?? "", size: -1, mtime: -1 };
};

const chat_snapshots = (chat_id: string, root: string, human: HumanRequest | null): ChatSnapshots => {
  const known = snapshots.get(chat_id);
  const anchor = human?.id ?? null;
  if (known?.anchor === anchor) {
    return known;
  }
  const next = {
    anchor,
    main_root: known?.roots.has(root) || known?.earlier.has(root) ? known.main_root : root,
    after_restart: !known && human !== null && human.at < process_started,
    roots: new Map<string, InstructionSnapshot>(),
    earlier: new Map([...(known?.earlier ?? []), ...(known?.roots ?? [])]),
  };
  snapshots.set(chat_id, next);
  return next;
};

const dirs_of = async (chat_id: string, root: string, main_root: string): Promise<string[]> => {
  const main_dirs = instruction_dirs(main_root, await instruction_fallback(chat_id));
  return root === main_root ? main_dirs : [root, ...main_dirs].filter(Boolean);
};

const lf = (text: string): string => text.replaceAll("\r\n", "\n");

const checked_out_text = async (root: string, name: string, git_dir: string, git: GitRunner): Promise<string | null> => {
  const commit = /^\S+ ([0-9a-f]{40,64}) /.exec((await read_optional(path.join(git_dir, "logs", "HEAD"))) ?? "")?.[1];
  if (!commit) return null;
  try {
    const blob = /^\d+ blob ([0-9a-f]+)\t/.exec(await git(["ls-tree", commit, "--", name], root))?.[1];
    return blob ? (await git(["cat-file", "blob", blob], root)).replace(/^\uFEFF/, "") : null;
  } catch (error) {
    console.warn(`[permissions] reading the first version of ${path.join(root, name)} failed: ${error_text(error)}`);
    return null;
  }
};

const baseline_file = async (chat_id: string, root: string, name: string, chat: ChatSnapshots, git: GitRunner): Promise<InstructionFile> => {
  if (root === chat.main_root) {
    return resolve_file(await dirs_of(chat_id, root, root), name);
  }
  const main = chat.roots.get(chat.main_root) ?? chat.earlier.get(chat.main_root);
  const shared = main?.files.find((file) => file.name === name) ?? { name, dir: root, text: null, size: -1, mtime: -1 };
  const own = await read_file(root, name);
  if (!own || own.text === null || own.text === shared.text) {
    return own ?? shared;
  }
  const location = await git_location(root);
  if (!location || location.git_dir === location.common_dir) {
    return write_entry(chat_id, path.join(root, name)) === null ? own : shared;
  }
  const first = await checked_out_text(root, name, location.git_dir, git);
  if (first === null) {
    return shared;
  }
  if (lf(first) === lf(own.text)) {
    return own;
  }
  return { ...own, text: own.text.includes("\r\n") ? lf(first).replaceAll("\n", "\r\n") : first, size: -1, mtime: -1 };
};

export const instruction_snapshot = async (chat_id: string, root: string, humans: HumanRequest[], git: GitRunner = run_git): Promise<InstructionSnapshot> => {
  const chat = chat_snapshots(chat_id, root, humans.at(-1) ?? null);
  const existing = chat.roots.get(root);
  if (existing) {
    return existing;
  }
  const earlier = root === chat.main_root ? undefined : chat.earlier.get(root);
  if (earlier) {
    const kept = { ...earlier, anchor: chat.anchor };
    chat.roots.set(root, kept);
    return kept;
  }
  const files = root ? await Promise.all(instruction_names.map((name) => baseline_file(chat_id, root, name, chat, git))) : [];
  const snapshot = { anchor: chat.anchor, number: humans.length, after_restart: chat.after_restart, files };
  chat.roots.set(root, snapshot);
  return snapshot;
};

export const refresh_instruction_snapshot = async (chat_id: string): Promise<void> => {
  const existing = snapshots.get(chat_id);
  if (existing) {
    await instruction_snapshot(chat_id, existing.main_root, human_requests_of(chat_id));
  }
};

export const diff_lines_text = (lines: DiffLine[]): string =>
  lines.map((line) => (line.kind === "gap" ? "@@" : `${line.kind === "add" ? "+" : line.kind === "remove" ? "-" : " "}${line.text}`)).join("\n");

const diff_text = (before: string | null, after: string | null): string => diff_lines_text(line_diff(before, after).lines);

export const agent_edits = async (chat_id: string, root: string): Promise<AgentEdits> => {
  const chat = snapshots.get(chat_id);
  const snapshot = chat?.roots.get(root);
  if (!chat || !snapshot || !root) {
    return { text: "", files: [] };
  }
  const dirs = await dirs_of(chat_id, root, chat.main_root);
  const blocks: string[] = [];
  const changed: string[] = [];
  for (const before of snapshot.files) {
    const current = await current_stat(dirs, before.name);
    if (current.dir === before.dir && current.size === before.size && current.mtime === before.mtime) {
      continue;
    }
    const after = await resolve_file(dirs, before.name);
    if (after.text === before.text) {
      continue;
    }
    changed.push(before.name);
    const state = before.text === null ? " (created)" : after.text === null ? " (deleted)" : "";
    blocks.push(`--- ${before.name}${state}\n${diff_text(before.text, after.text)}`);
  }
  return { text: blocks.join("\n"), files: changed };
};

export const forget_instruction_files = (chat_id: string): void => {
  snapshots.delete(chat_id);
};
