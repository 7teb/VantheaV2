import fs from "node:fs/promises";
import path from "node:path";
import { require_git_tool } from "../git/locate.ts";
import { detect_repo, entry_kind, fsmonitor_off } from "../git/repo.ts";
import { exec_git, git_ok, type GitTool } from "../git/run.ts";
import { ledger_add, ledger_drop, type LedgerBranch } from "./ledger.ts";
import { remove_worktree_folder } from "./remove.ts";
import { count_status } from "./work.ts";

export type AgentTree = { path: string; project_path: string; branch: LedgerBranch };

export const track_agent_tree = (tree: AgentTree): Promise<void> =>
  ledger_add({ path: tree.path, project_path: tree.project_path, state: "agent", at: new Date().toISOString(), branch: tree.branch });

const same_file = async (left: string, right: string): Promise<boolean> => {
  if ((await entry_kind(right)) !== "file") return false;
  const [own, main] = await Promise.all([fs.stat(left), fs.stat(right)]);
  return own.size === main.size && (await fs.readFile(left)).equals(await fs.readFile(right));
};

const only_copies = async (target: string, original: string): Promise<boolean> => {
  const info = await fs.lstat(target);
  if (info.isSymbolicLink()) return true;
  if (!info.isDirectory()) return same_file(target, original);
  for (const name of await fs.readdir(target)) {
    if (!(await only_copies(path.join(target, name), path.join(original, name)))) return false;
  }
  return true;
};

const ignored_unchanged = async (tool: GitTool, tree: AgentTree): Promise<boolean> => {
  const status = await exec_git(tool, { cwd: tree.path, args: ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignored=matching"], flags: fsmonitor_off });
  const ignored = git_ok(status, `git status --ignored in ${tree.path}`)
    .toString("utf8")
    .split("\0")
    .flatMap((record) => (record.startsWith("!! ") ? [record.slice(3)] : []));
  if (ignored.length === 0) return true;
  const main = await detect_repo(tool, tree.branch.repo_dir);
  if (main.kind !== "repo") {
    throw new Error(`the repository ${tree.branch.repo_dir} of the agent worktree ${tree.path} cannot be read (${main.kind})`);
  }
  for (const file of ignored) {
    if (!(await only_copies(path.join(tree.path, file), path.join(main.paths.top, file)))) return false;
  }
  return true;
};

const unchanged = async (tree: AgentTree): Promise<boolean> => {
  const tool = await require_git_tool();
  const status = await exec_git(tool, { cwd: tree.path, args: ["status", "--porcelain=v1", "-z", "--untracked-files=all"], flags: fsmonitor_off });
  if (count_status(git_ok(status, `git status in ${tree.path}`).toString("utf8")) > 0) {
    return false;
  }
  const head = await exec_git(tool, { cwd: tree.path, args: ["rev-parse", "HEAD"], flags: fsmonitor_off });
  return git_ok(head, `git rev-parse HEAD in ${tree.path}`).toString("utf8").trim() === tree.branch.base && (await ignored_unchanged(tool, tree));
};

const drop_branch = async (tree: AgentTree): Promise<void> => {
  const tool = await require_git_tool();
  const { name, base, repo_dir } = tree.branch;
  const registered = await exec_git(tool, { cwd: repo_dir, args: ["worktree", "list", "--porcelain"], flags: fsmonitor_off });
  if (git_ok(registered, `git worktree list in ${repo_dir}`).toString("utf8").split(/\r?\n/).some((line) => line === `branch refs/heads/${name}`)) return;
  const dropped = await exec_git(tool, { cwd: repo_dir, args: ["update-ref", "-d", `refs/heads/${name}`, base], flags: fsmonitor_off });
  if (dropped.code !== 0) {
    console.warn(`[worktrees] the branch ${name} of the removed agent worktree ${tree.path} stays: ${dropped.stderr.trim()}`);
  }
};

export const remove_agent_tree = async (tree: AgentTree): Promise<void> => {
  await ledger_add({ path: tree.path, project_path: tree.project_path, state: "removing", at: new Date().toISOString(), branch: tree.branch });
  await remove_worktree_folder(tree.project_path, tree.path);
  await drop_branch(tree);
  await ledger_drop(tree.path);
};

export const settle_agent_tree = async (tree: AgentTree): Promise<boolean> => {
  if ((await entry_kind(tree.path)) !== null && !(await unchanged(tree))) {
    await ledger_drop(tree.path);
    return true;
  }
  await remove_agent_tree(tree);
  return false;
};
