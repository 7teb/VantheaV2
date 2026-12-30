import type { GitEntry, GitRepoView } from "../../shared/git-view.ts";
import { is_secret_path } from "../../shared/secret-path.ts";

const left_out_of_commit = (view: GitRepoView, entry: GitEntry): boolean => {
  if (entry.nested_repo) return true;
  if (entry.status !== "untracked" && entry.status !== "added") return false;
  const { prefix } = view.repo;
  return is_secret_path(prefix && entry.path.startsWith(`${prefix}/`) ? entry.path.slice(prefix.length + 1) : entry.path);
};

const taken_files = (view: GitRepoView, entry: GitEntry): number => {
  if (entry.status === "ignored") return 0;
  if (entry.new_files !== undefined) return entry.new_files;
  return left_out_of_commit(view, entry) ? 0 : 1;
};

export const commit_count = (view: GitRepoView): number => view.entries.reduce((count, entry) => count + taken_files(view, entry), 0);
