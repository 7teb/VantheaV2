import type { GitRepoView } from "../../shared/git-view.ts";
import type { SeenBranch } from "../../shared/ipc/git-actions.ts";
import { exec_git, git_ok, type GitConfigPair, type GitTool } from "./run.ts";

const place = (seen: SeenBranch): string => `${seen.branch || "no branch"} at ${seen.head.slice(0, 9) || "no commit"}`;

const difference = (shown: SeenBranch, now: SeenBranch): string | null =>
  shown.branch === now.branch && shown.head === now.head ? null : `the checkout moved from ${place(shown)} to ${place(now)}, nothing was sent`;

export const shown_place = (view: GitRepoView): SeenBranch => ({ branch: view.branch.name ?? "", head: view.head ?? "" });

export const view_moved = (view: GitRepoView, seen: SeenBranch): string | null => difference(seen, shown_place(view));

export const checkout_moved = async (tool: GitTool, top: string, config: GitConfigPair[], view: GitRepoView): Promise<string | null> => {
  const output = git_ok(await exec_git(tool, { cwd: top, args: ["rev-parse", "HEAD", "--symbolic-full-name", "HEAD"], config }), `git rev-parse HEAD in ${top}`).toString("utf8");
  const [head = "", ref = ""] = output.split(/\r?\n/).map((line) => line.trim());
  return difference(shown_place(view), { branch: ref.startsWith("refs/heads/") ? ref.slice("refs/heads/".length) : "", head });
};
