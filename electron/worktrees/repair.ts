import path from "node:path";
import { require_git_tool } from "../git/locate.ts";
import { entry_kind, fsmonitor_off } from "../git/repo.ts";
import { exec_git, git_ok } from "../git/run.ts";
import { path_key } from "../storage/paths.ts";
import { listed_dirs } from "./sweep.ts";

export const repair_worktrees = async (main_dir: string, paths: string[]): Promise<void> => {
  const present: string[] = [];
  for (const dir of new Map(paths.map((entry) => [path_key(entry), entry])).values()) {
    if ((await entry_kind(dir)) === "dir") {
      present.push(dir);
    }
  }
  if (present.length === 0) {
    return;
  }
  try {
    const tool = await require_git_tool();
    git_ok(await exec_git(tool, { cwd: main_dir, args: ["worktree", "repair", ...present], flags: fsmonitor_off }), `git worktree repair in ${main_dir}`);
    console.info(`[worktrees] repaired ${present.length} worktree links after ${main_dir} was renamed`);
  } catch (error) {
    console.error(`[worktrees] repairing the worktrees ${present.join(", ")} of ${main_dir} failed:`, error);
  }
};

export const repair_moved_worktrees = async (worktrees_dir: string): Promise<void> => {
  const leaves: string[] = [];
  for (const holder of await listed_dirs(worktrees_dir)) {
    for (const leaf of await listed_dirs(holder)) {
      if ((await entry_kind(path.join(leaf, ".git"))) === "file") {
        leaves.push(leaf);
      }
    }
  }
  if (leaves.length === 0) {
    return;
  }
  const tool = await require_git_tool();
  for (const leaf of leaves) {
    try {
      git_ok(await exec_git(tool, { cwd: leaf, args: ["worktree", "repair"], flags: fsmonitor_off }), `git worktree repair in ${leaf}`);
    } catch (error) {
      console.error(`[worktrees] repairing the moved worktree ${leaf} failed:`, error);
    }
  }
  console.info(`[worktrees] repaired the links of ${leaves.length} worktrees moved with the data folder`);
};
