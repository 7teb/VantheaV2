import fs from "node:fs/promises";
import path from "node:path";
import { error_code } from "./coerce.ts";

export type StoragePaths = {
  user_data: string;
  root: string;
  settings: string;
  secrets: string;
  chatgpt: string;
  chats: string;
  chat_index: string;
  chat_data: string;
  chat_search: string;
  attachments: string;
  images: string;
  favicons: string;
  artifacts: string;
  retired_snapshots: string;
  background: string;
  scheduled: string;
  agents: string;
  workflows: string;
  memories: string;
  skills: string;
  workspaces: string;
  worktrees: string;
  worktree_ledger: string;
  turn_diffs: string;
  reads: string;
  plan_errors: string;
  legacy_settings: string;
  legacy_artifacts: string;
  legacy_memories: string;
  legacy_skills: string;
};

export const default_data_root = (user_data: string): string => path.join(user_data, "v2");

const storage_paths_for = (user_data: string, root: string): StoragePaths => {
  const chats = path.join(root, "chats");
  return {
    user_data,
    root,
    settings: path.join(root, "settings.json"),
    secrets: path.join(root, "secrets.json"),
    chatgpt: path.join(root, "chatgpt.json"),
    chats,
    chat_index: path.join(chats, "index.json"),
    chat_data: path.join(chats, "data"),
    chat_search: path.join(chats, "search"),
    attachments: path.join(root, "media", "attachments"),
    images: path.join(root, "media", "images"),
    favicons: path.join(root, "media", "favicons"),
    artifacts: path.join(root, "artifacts.json"),
    retired_snapshots: path.join(root, "snapshots"),
    background: path.join(root, "background.json"),
    scheduled: path.join(root, "scheduled-tasks.json"),
    agents: path.join(root, "agents"),
    workflows: path.join(root, "workflows"),
    memories: path.join(root, "memories.json"),
    skills: path.join(root, "skills"),
    workspaces: path.join(root, "workspaces"),
    worktrees: path.join(root, "worktrees"),
    worktree_ledger: path.join(root, "worktrees", "ledger.json"),
    turn_diffs: path.join(root, "turn-diffs"),
    reads: path.join(root, "reads"),
    plan_errors: path.join(root, "plan-errors.jsonl"),
    legacy_settings: path.join(user_data, "settings.json"),
    legacy_artifacts: path.join(user_data, "artifacts.json"),
    legacy_memories: path.join(user_data, "memories-v2.json"),
    legacy_skills: path.join(user_data, "skills"),
  };
};

export const storage_dirs = (paths: StoragePaths): string[] => [
  paths.root,
  paths.chats,
  paths.chat_data,
  paths.chat_search,
  paths.attachments,
  paths.images,
  paths.favicons,
  paths.skills,
  paths.agents,
  paths.workflows,
  paths.worktrees,
  paths.turn_diffs,
  paths.reads,
];

let current: StoragePaths | null = null;

export const set_storage_root = (user_data: string, root = default_data_root(user_data)): StoragePaths => {
  current = storage_paths_for(user_data, root);
  return current;
};

export const storage_paths = (): StoragePaths => {
  if (!current) {
    throw new Error("storage paths requested before init_persistence set the storage root");
  }
  return current;
};

export const ensure_storage_dirs = async (paths: StoragePaths) => {
  for (const dir of storage_dirs(paths)) {
    await fs.mkdir(dir, { recursive: true });
  }
};

export const remove_retired_snapshots = async (paths: StoragePaths): Promise<boolean> => {
  try {
    await fs.stat(paths.retired_snapshots);
  } catch (error) {
    if (error_code(error) === "ENOENT") {
      return false;
    }
    throw error;
  }
  await fs.rm(paths.retired_snapshots, { recursive: true, force: true });
  console.info(`[storage] removed the retired undo snapshot folder ${paths.retired_snapshots}`);
  return true;
};

export const path_key = (value: string): string => value.trim().replace(/[\\/]+/g, "/").replace(/\/+$/, "").toLowerCase();

export const path_within = (root: string, target: string): boolean => {
  const [base, key] = [path_key(root), path_key(target)];
  return key === base || key.startsWith(`${base}/`);
};

export const folder_name = (value: string): string => {
  const parts = value.replace(/[\\/]+$/, "").split(/[\\/]/);
  return parts.at(-1) || value;
};
