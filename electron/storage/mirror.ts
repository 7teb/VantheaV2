import type { Stats } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { remove_tree } from "../worktrees/links.ts";
import { error_code, missing_path } from "./coerce.ts";

export type MirrorProgress = { done: number; total: number };

export type MirrorOptions = { keep: ReadonlySet<string>; live: boolean; on_progress?: (progress: MirrorProgress) => void };

const settled_ms = 2000;

type TreeEntry = { kind: "dir" } | { kind: "file"; size: number; mtime_ms: number } | { kind: "link"; target: string; dir: boolean };

const lstat_present = async (target: string): Promise<Stats | null> => {
  try {
    return await fs.lstat(target);
  } catch (error) {
    if (missing_path(error)) {
      return null;
    }
    throw error;
  }
};

const read_names = async (dir: string): Promise<string[]> => {
  try {
    return await fs.readdir(dir);
  } catch (error) {
    if (missing_path(error)) {
      return [];
    }
    throw error;
  }
};

const link_entry = async (full: string): Promise<TreeEntry> => {
  const target = await fs.readlink(full);
  const dir = await fs.stat(full).then(
    (info) => info.isDirectory(),
    () => true,
  );
  return { kind: "link", target, dir };
};

const scan_tree = async (root: string): Promise<Map<string, TreeEntry>> => {
  const entries = new Map<string, TreeEntry>();
  const walk = async (relative: string) => {
    for (const name of await read_names(path.join(root, relative))) {
      const child = path.join(relative, name);
      const full = path.join(root, child);
      const info = await lstat_present(full);
      if (!info) {
        continue;
      }
      if (info.isSymbolicLink()) {
        entries.set(child, await link_entry(full));
      } else if (info.isDirectory()) {
        entries.set(child, { kind: "dir" });
        await walk(child);
      } else if (info.isFile()) {
        entries.set(child, { kind: "file", size: info.size, mtime_ms: info.mtimeMs });
      }
    }
  };
  await walk("");
  return entries;
};

const same_file = (left: TreeEntry, right: TreeEntry | undefined): boolean =>
  left.kind === "file" && right?.kind === "file" && left.size === right.size && Math.abs(left.mtime_ms - right.mtime_ms) < 0.001;

const same_shape = (left: TreeEntry, right: TreeEntry): boolean => {
  if (left.kind === "link" && right.kind === "link") {
    return left.target === right.target && left.dir === right.dir;
  }
  return left.kind === right.kind;
};

const replace_file = async (source: string, target: string): Promise<void> => {
  try {
    await fs.copyFile(source, target);
  } catch (error) {
    if (error_code(error) !== "EPERM" || !(await lstat_present(target))) {
      throw error;
    }
    await remove_tree(target);
    await fs.copyFile(source, target);
  }
};

const copy_file = async (source: string, target: string, stamp_ms: number): Promise<boolean> => {
  try {
    await replace_file(source, target);
  } catch (error) {
    if (missing_path(error) && !(await lstat_present(source))) {
      return false;
    }
    throw error;
  }
  const seconds = stamp_ms / 1000;
  await fs.utimes(target, seconds, seconds);
  return true;
};

export const tree_bytes = async (root: string): Promise<number> => {
  let total = 0;
  for (const entry of (await scan_tree(root)).values()) {
    total += entry.kind === "file" ? entry.size : 0;
  }
  return total;
};

export const mirror_tree = async (source: string, target: string, { keep, live, on_progress = () => undefined }: MirrorOptions): Promise<void> => {
  await fs.mkdir(target, { recursive: true });
  const started = Date.now();
  const wanted = await scan_tree(source);
  const present = await scan_tree(target);
  for (const [relative, entry] of present) {
    const source_entry = wanted.get(relative);
    if (keep.has(relative) || (source_entry && same_shape(source_entry, entry))) {
      continue;
    }
    await remove_tree(path.join(target, relative));
    present.delete(relative);
  }
  let total = 0;
  for (const entry of wanted.values()) {
    total += entry.kind === "file" ? entry.size : 0;
  }
  let done = 0;
  on_progress({ done, total });
  for (const [relative, entry] of wanted) {
    const destination = path.join(target, relative);
    if (entry.kind === "dir") {
      await fs.mkdir(destination, { recursive: true });
      continue;
    }
    if (entry.kind === "link") {
      if (!present.has(relative)) {
        await fs.symlink(entry.target, destination, entry.dir ? "junction" : "file");
      }
      continue;
    }
    if (!same_file(entry, present.get(relative))) {
      const unsettled = live && started - entry.mtime_ms < settled_ms;
      await copy_file(path.join(source, relative), destination, unsettled ? entry.mtime_ms - settled_ms : entry.mtime_ms);
    }
    done += entry.size;
    on_progress({ done, total });
  }
};
