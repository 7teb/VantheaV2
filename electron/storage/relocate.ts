import fs from "node:fs/promises";
import path from "node:path";
import type { DataFolderPlan, DataFolderRefusal } from "../../shared/ipc/storage.ts";
import { missing_path } from "./coerce.ts";
import { move_marker, old_root_swept, write_location } from "./location.ts";
import { mirror_tree, tree_bytes, type MirrorProgress } from "./mirror.ts";
import { path_key, path_within } from "./paths.ts";

const entry_is = async (target: string, kind: "file" | "dir"): Promise<boolean> => {
  try {
    const info = await fs.stat(target);
    return kind === "file" ? info.isFile() : info.isDirectory();
  } catch (error) {
    if (missing_path(error)) {
      return false;
    }
    throw error;
  }
};

const holds_data = async (dir: string): Promise<boolean> => (await entry_is(path.join(dir, "settings.json"), "file")) && (await entry_is(path.join(dir, "chats"), "dir"));

const free_bytes = async (dir: string): Promise<number> => {
  const info = await fs.statfs(dir);
  return info.bavail * info.bsize;
};

export const plan_data_move = async (root: string, target: string): Promise<DataFolderPlan> => {
  const refused = (reason: DataFolderRefusal, bytes = 0, free = 0): DataFolderPlan => ({ kind: "refused", target, reason, bytes, free });
  if (path_key(target) === path_key(root)) {
    return refused("current");
  }
  if (path_within(root, target) || path_within(target, root)) {
    return refused("overlap");
  }
  const names = await fs.readdir(target);
  const resuming = names.includes(move_marker);
  if (!resuming && names.length > 0) {
    return (await holds_data(target)) ? { kind: "adopt", target } : refused("not_empty");
  }
  const bytes = await tree_bytes(root);
  const reusable = resuming ? await tree_bytes(target) : 0;
  const free = await free_bytes(target);
  return free + reusable < bytes ? refused("space", bytes, free) : { kind: "move", target, bytes };
};

let moving = false;

export const apply_data_move = async (user_data: string, root: string, target: string, on_progress: (progress: MirrorProgress) => void): Promise<"move" | "adopt"> => {
  if (moving) {
    throw new Error("the data folder is already being moved");
  }
  moving = true;
  try {
    await old_root_swept();
    const plan = await plan_data_move(root, target);
    if (plan.kind === "refused") {
      throw new Error(`${target} cannot become the data folder (${plan.reason})`);
    }
    if (plan.kind === "adopt") {
      await write_location(user_data, { path: target });
      return "adopt";
    }
    await fs.writeFile(path.join(target, move_marker), JSON.stringify({ from: root }));
    await mirror_tree(root, target, { keep: new Set([move_marker]), live: true, on_progress });
    await write_location(user_data, { path: root, move_to: target });
    return "move";
  } finally {
    moving = false;
  }
};
