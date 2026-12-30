import fs from "node:fs/promises";
import path from "node:path";
import { fsmonitor_off } from "../git/repo.ts";
import { exec_git, git_ok, type GitTool } from "../git/run.ts";
import { error_text, missing_path } from "../storage/coerce.ts";
import { path_key } from "../storage/paths.ts";
import { free_branch } from "./naming.ts";

export type CommitHome = { branch: string; exists: boolean };

export const run_git = async (tool: GitTool, cwd: string, args: string[]): Promise<string> =>
  git_ok(await exec_git(tool, { cwd, args, flags: fsmonitor_off }), `git ${args.slice(0, 2).join(" ")} in ${cwd}`).toString("utf8");

const output_lines = (text: string): string[] =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

const local_branches = async (tool: GitTool, top: string): Promise<string[]> => output_lines(await run_git(tool, top, ["for-each-ref", "--format=%(refname:strip=2)", "refs/heads/"]));

export const reserve_branch = async (tool: GitTool, top: string, wanted: string, base: string): Promise<string> => {
  const contended: string[] = [];
  for (;;) {
    const name = free_branch(wanted, [...await local_branches(tool, top), ...contended]);
    await run_git(tool, top, ["check-ref-format", "--branch", name]);
    const reserved = await exec_git(tool, { cwd: top, args: ["update-ref", `refs/heads/${name}`, base, "0".repeat(base.length)], flags: fsmonitor_off });
    if (reserved.code === 0) {
      return name;
    }
    if (free_branch(name, await local_branches(tool, top)) === name && !/already exists|file exists/i.test(reserved.stderr)) {
      git_ok(reserved, `reserving the worktree branch ${name} in ${top}`);
    }
    contended.push(name);
  }
};

const real_key = async (target: string): Promise<string> => {
  try {
    return path_key(await fs.realpath(target));
  } catch (error) {
    const parent = path.dirname(target);
    if (missing_path(error) && parent !== target) {
      return path_key(path.join(await real_key(parent), path.basename(target)));
    }
    console.warn(`[worktrees] resolving the real path of ${target} failed: ${error_text(error)}`);
    return path_key(target);
  }
};

export const detached_commit = async (tool: GitTool, repo_dir: string, worktree_path: string): Promise<string | null> => {
  const wanted = new Set([path_key(worktree_path), await real_key(worktree_path)]);
  for (const block of (await run_git(tool, repo_dir, ["worktree", "list", "--porcelain"])).split(/\r?\n\r?\n/)) {
    const lines = output_lines(block);
    if (!lines.some((line) => line.startsWith("worktree ") && wanted.has(path_key(line.slice("worktree ".length))))) continue;
    const commit = lines.find((line) => line.startsWith("HEAD "))?.slice("HEAD ".length) ?? null;
    return lines.includes("detached") ? commit : null;
  }
  return null;
};

export const commit_home = async (tool: GitTool, repo_dir: string, commit: string, wanted: string): Promise<CommitHome | null> => {
  const refs = output_lines(await run_git(tool, repo_dir, ["for-each-ref", "--contains", commit, "--format=%(refname)", "refs/heads/", "refs/remotes/"]));
  const heads = refs.flatMap((ref) => (ref.startsWith("refs/heads/") ? [ref.slice("refs/heads/".length)] : []));
  const held = heads.find((name) => name === wanted) ?? heads[0];
  if (held !== undefined) return { branch: held, exists: true };
  return refs.length > 0 ? null : { branch: free_branch(wanted, await local_branches(tool, repo_dir)), exists: false };
};

export const keep_detached_commits = async (tool: GitTool, repo_dir: string, worktree_path: string, wanted: string): Promise<void> => {
  const commit = await detached_commit(tool, repo_dir, worktree_path);
  const home = commit ? await commit_home(tool, repo_dir, commit, wanted) : null;
  if (!commit || !home || home.exists) return;
  const name = await reserve_branch(tool, repo_dir, wanted, commit);
  console.info(`[worktrees] the commits of the detached worktree ${worktree_path} up to ${commit} stay on the new branch ${name}`);
};
