import fs from "node:fs/promises";
import path from "node:path";
import { is_record, missing_path } from "./coerce.ts";
import { read_json, write_json } from "./json-file.ts";

const content_dirs = new Set(["workspaces", "media", "turn-diffs", "skills"]);

const kept_keys = new Set(["claude_session"]);

const path_parts = (value: string): string[] => value.split(/[\\/]+/).filter(Boolean);

const rebase_path = (value: string, from: readonly string[], to: string): string => {
  if (!path.isAbsolute(value)) {
    return value;
  }
  const parts = path_parts(value);
  if (parts.length < from.length || from.some((part, index) => part.toLowerCase() !== parts[index].toLowerCase())) {
    return value;
  }
  return path.join(to, ...parts.slice(from.length));
};

const rebase_value = (value: unknown, from: readonly string[], to: string): unknown => {
  if (typeof value === "string") {
    return rebase_path(value, from, to);
  }
  if (Array.isArray(value)) {
    return value.map((entry) => rebase_value(entry, from, to));
  }
  if (is_record(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, kept_keys.has(key) ? entry : rebase_value(entry, from, to)]));
  }
  return value;
};

const record_files = async (root: string, relative = ""): Promise<string[]> => {
  let names: string[];
  try {
    names = await fs.readdir(path.join(root, relative));
  } catch (error) {
    if (missing_path(error)) {
      return [];
    }
    throw error;
  }
  const files: string[] = [];
  for (const name of names) {
    const child = path.join(relative, name);
    const info = await fs.lstat(path.join(root, child));
    if (info.isDirectory()) {
      const skipped = relative === "" ? content_dirs.has(name) : path_parts(relative)[0] === "worktrees";
      files.push(...(skipped ? [] : await record_files(root, child)));
    } else if (info.isFile() && name.endsWith(".json")) {
      files.push(path.join(root, child));
    }
  }
  return files;
};

export const rebase_records = async (root: string, from: string, to: string): Promise<number> => {
  const from_parts = path_parts(from);
  let changed = 0;
  for (const file of await record_files(root)) {
    const read = await read_json(file);
    if (read.status !== "ok") {
      console.warn(`[storage] ${file} could not be read while moving stored paths to ${to} (${read.status}), it is left as it is`);
      continue;
    }
    const rebased = rebase_value(read.value, from_parts, to);
    if (JSON.stringify(rebased) !== JSON.stringify(read.value)) {
      await write_json(file, rebased);
      changed += 1;
    }
  }
  return changed;
};
