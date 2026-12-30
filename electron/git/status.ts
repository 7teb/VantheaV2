import fs from "node:fs/promises";
import path from "node:path";
import type { GitEntry } from "../../shared/git-view.ts";
import { is_secret_path } from "../../shared/secret-path.ts";
import { parse_status, type StatusBranch } from "../../shared/git/status-parse.ts";
import { error_code, missing_path } from "../storage/coerce.ts";
import type { RepoPaths } from "./repo.ts";
import { exec_git, git_ok, type GitConfigPair, type GitTool } from "./run.ts";

export type ProjectStatus = { raw: Buffer; folders: string; branch: StatusBranch; entries: GitEntry[]; outside: boolean };

const status_args = ["status", "--porcelain=v2", "--branch", "--show-stash", "-z", "--untracked-files=normal", "--ignored=matching", "--", "."];

export const run_status = async (tool: GitTool, root: string, config: GitConfigPair[], signal?: AbortSignal): Promise<Buffer> =>
  git_ok(await exec_git(tool, { cwd: root, args: status_args, config, signal }), `git status in ${root}`);

const has_git_entry = async (dir: string): Promise<boolean> => {
  try {
    await fs.stat(path.join(dir, ".git"));
    return true;
  } catch (error) {
    if (!missing_path(error)) console.warn(`[git] checking ${dir} for its own repository failed: ${error_code(error) || String(error)}`);
    return false;
  }
};

const new_folder = (entry: GitEntry): boolean => entry.status === "untracked" && entry.path.endsWith("/") && !entry.nested_repo;

const project_relative = (repo_path: string, prefix: string): string => {
  if (repo_path.toLowerCase().startsWith(prefix.toLowerCase())) {
    return repo_path.slice(prefix.length);
  }
  const depth = prefix.split("/").filter(Boolean).length;
  return `${"../".repeat(depth)}${repo_path}`;
};

export const list_new_files = async (tool: GitTool, root: string, config: GitConfigPair[], signal?: AbortSignal): Promise<string[]> =>
  git_ok(await exec_git(tool, { cwd: root, args: ["ls-files", "-z", "--others", "--exclude-standard", "--", "."], config, signal }), `git ls-files --others in ${root}`)
    .toString("utf8")
    .split("\0")
    .filter(Boolean);

const count_new_files = (entries: GitEntry[], files: string[]): GitEntry[] => {
  const counts = new Map(entries.filter(new_folder).map((entry) => [entry.path, 0]));
  for (const file of files) {
    if (file.endsWith("/") || is_secret_path(file)) continue;
    for (let at = file.indexOf("/"); at >= 0; at = file.indexOf("/", at + 1)) {
      const folder = file.slice(0, at + 1);
      const count = counts.get(folder);
      if (count !== undefined) counts.set(folder, count + 1);
    }
  }
  return entries.map((entry) => (new_folder(entry) ? { ...entry, new_files: counts.get(entry.path) ?? 0 } : entry));
};

export const parse_project_status = async (raw: Buffer, paths: RepoPaths, new_files: () => Promise<string[]>): Promise<ProjectStatus> => {
  const parsed = parse_status(raw.toString("utf8"));
  const prefix = paths.prefix;
  const key = prefix.toLowerCase();
  const outside = key !== "" && parsed.entries.some((entry) => (entry.status === "untracked" || entry.status === "ignored") && entry.path.toLowerCase() === key);
  if (outside) {
    return { raw, folders: "", branch: parsed.branch, entries: [], outside };
  }
  const inside = parsed.entries.filter((entry) => entry.path.toLowerCase().startsWith(key) && entry.path.length > key.length);
  const listed = await Promise.all(
    inside.map(async (entry): Promise<GitEntry> => ({
      ...entry,
      path: entry.path.slice(prefix.length),
      orig_path: entry.orig_path === null ? null : project_relative(entry.orig_path, prefix),
      nested_repo: entry.status === "untracked" && entry.path.endsWith("/") && (await has_git_entry(path.join(paths.top, entry.path))),
    })),
  );
  const entries = listed.some(new_folder) ? count_new_files(listed, await new_files()) : listed;
  const folders = JSON.stringify(entries.flatMap((entry) => (entry.nested_repo || entry.new_files !== undefined ? [[entry.path, entry.new_files ?? null]] : [])));
  return { raw, folders, branch: parsed.branch, entries, outside };
};

export const same_status = (left: ProjectStatus | null, right: ProjectStatus): boolean => left !== null && left.raw.equals(right.raw) && left.folders === right.folders;
