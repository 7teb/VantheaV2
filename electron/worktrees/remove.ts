import path from "node:path";
import type { ChatWorktree } from "../../shared/chat.ts";
import { list_chats } from "../chats/store.ts";
import { require_git_tool } from "../git/locate.ts";
import { entry_kind, fsmonitor_off, has_repository } from "../git/repo.ts";
import { exec_git, git_ok, type GitTool } from "../git/run.ts";
import { follow_project } from "../project/follow.ts";
import { path_key, storage_paths } from "../storage/paths.ts";
import { keep_detached_commits } from "./branches.ts";
import { ledger_add, ledger_drop, type LedgerEntry } from "./ledger.ts";
import { remove_tree, retry_busy } from "./links.ts";
import { branch_prefix, branch_slug } from "./naming.ts";
import { changed_files, take_reported_changes } from "./work.ts";

export type WorktreeRelease = { chat_id: string; project_path: string; worktree: ChatWorktree; settled: Promise<unknown> };

const settle_cap_ms = 15_000;

export const id_folder = (worktree_path: string): string => {
  const root = storage_paths().worktrees;
  const holder = path.dirname(path.resolve(worktree_path));
  if (path_key(path.dirname(holder)) !== path_key(root) || !/^[0-9a-f]{8}$/i.test(path.basename(holder))) {
    throw new Error(`refusing to touch ${worktree_path}: it is not a worktree folder of VantheaX under ${root}`);
  }
  return holder;
};

const settle_within = (settled: Promise<unknown>, ms: number): Promise<unknown> => {
  let timer: NodeJS.Timeout | undefined;
  const cap = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  return Promise.race([Promise.allSettled([settled]), cap]).finally(() => clearTimeout(timer));
};

const project_repository = async (project_path: string, skipped: string): Promise<{ tool: GitTool; main_dir: string } | null> => {
  const main_dir = await follow_project(project_path);
  if ((await entry_kind(main_dir)) !== "dir") {
    console.warn(`[worktrees] the project folder ${main_dir} is missing, ${skipped} was skipped`);
    return null;
  }
  const tool = await require_git_tool();
  if (!(await has_repository(tool, main_dir))) {
    console.warn(`[worktrees] the project folder ${main_dir} is no longer a Git repository, ${skipped} was skipped`);
    return null;
  }
  return { tool, main_dir };
};

const prune_worktrees = async (project_path: string) => {
  const repository = await project_repository(project_path, "git worktree prune");
  if (!repository) return;
  const { tool, main_dir } = repository;
  git_ok(await exec_git(tool, { cwd: main_dir, args: ["worktree", "prune"], flags: fsmonitor_off }), `git worktree prune in ${main_dir}`);
};

export const remove_worktree_folder = async (project_path: string, worktree_path: string): Promise<void> => {
  const holder = id_folder(worktree_path);
  await retry_busy(`removing the worktree folder ${holder}`, () => remove_tree(holder));
  await prune_worktrees(project_path);
};

const keep_commits = async (entry: LedgerEntry): Promise<void> => {
  const repository = await project_repository(entry.project_path, `keeping the commits of the worktree ${entry.path}`);
  if (!repository) return;
  await keep_detached_commits(repository.tool, repository.main_dir, entry.path, entry.keep_as ?? `${branch_prefix}${branch_slug("", path.basename(id_folder(entry.path)))}`);
};

export const finish_removal = async (entry: LedgerEntry): Promise<boolean> => {
  if (entry.reported_clean && (await entry_kind(entry.path)) === "dir") {
    const changed = await changed_files(await require_git_tool(), entry.path);
    if (changed > 0) {
      await ledger_drop(entry.path);
      console.warn(`[worktrees] the worktree ${entry.path} stays: it got ${changed} uncommitted changes after it was reported clean for the deletion`);
      return false;
    }
    await ledger_add({ ...entry, reported_clean: false });
  }
  await keep_commits(entry);
  await remove_worktree_folder(entry.project_path, entry.path);
  await ledger_drop(entry.path);
  return true;
};

export const shares_worktree = (worktree_path: string, except: Set<string> = new Set()): boolean =>
  list_chats().some((meta) => !except.has(meta.id) && meta.worktree !== undefined && path_key(meta.worktree.path) === path_key(worktree_path));

export const release_worktree = async (input: WorktreeRelease): Promise<void> => {
  const { worktree } = input;
  if (shares_worktree(worktree.path, new Set([input.chat_id]))) {
    console.info(`[worktrees] the worktree ${worktree.path} of the deleted chat ${input.chat_id} stays, another chat still uses it`);
    return;
  }
  id_folder(worktree.path);
  const entry: LedgerEntry = {
    path: worktree.path,
    project_path: input.project_path,
    state: "removing",
    at: new Date().toISOString(),
    keep_as: worktree.branch,
    reported_clean: take_reported_changes(worktree.path) === 0,
  };
  await ledger_add(entry);
  await settle_within(input.settled, settle_cap_ms);
  await finish_removal(entry);
};
