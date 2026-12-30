import fs from "node:fs/promises";
import path from "node:path";
import { remove_tree, retry_busy } from "../worktrees/links.ts";
import { as_record, error_text, missing_path } from "./coerce.ts";
import { read_json, write_json } from "./json-file.ts";
import { mirror_tree } from "./mirror.ts";
import { default_data_root, path_within } from "./paths.ts";
import { rebase_records } from "./rebase.ts";

export type DataLocation = { path: string; move_to?: string; remove?: string };

export type ResolvedRoot = { root: string; moved_from: string | null };

export const move_marker = ".vantheax-move";

export const location_file = (user_data: string): string => path.join(user_data, "data-folder.json");

const absolute_or_none = (value: unknown, field: string, file: string): string | undefined => {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "string" || !path.isAbsolute(value)) {
    throw new Error(`${field} in ${file} must be an absolute path, got ${JSON.stringify(value)}`);
  }
  return value;
};

export const read_location = async (user_data: string): Promise<DataLocation | null> => {
  const file = location_file(user_data);
  const read = await read_json(file);
  if (read.status === "missing") {
    return null;
  }
  if (read.status === "corrupt") {
    throw new Error(`the data folder pointer ${file} is not valid JSON (${read.error}); fix or delete it to use the default folder ${default_data_root(user_data)}`);
  }
  const raw = as_record(read.value);
  const root = absolute_or_none(raw.path, "path", file);
  if (!root) {
    throw new Error(`the data folder pointer ${file} has no path`);
  }
  const move_to = absolute_or_none(raw.move_to, "move_to", file);
  const remove = absolute_or_none(raw.remove, "remove", file);
  return { path: root, ...(move_to ? { move_to } : {}), ...(remove ? { remove } : {}) };
};

export const write_location = (user_data: string, location: DataLocation): Promise<void> => write_json(location_file(user_data), location);

const overlapping = (first: string, second: string): boolean => path_within(first, second) || path_within(second, first);

const exists = async (target: string): Promise<boolean> => {
  try {
    await fs.stat(target);
    return true;
  } catch (error) {
    if (missing_path(error)) {
      return false;
    }
    throw error;
  }
};

let move_error: string | null = null;

export const last_move_error = (): string | null => move_error;

const finish_move = async (user_data: string, from: string, to: string): Promise<ResolvedRoot> => {
  let step = "copy";
  try {
    if (!(await exists(from))) {
      throw new Error(`the current data folder ${from} does not exist`);
    }
    await mirror_tree(from, to, { keep: new Set([move_marker]), live: false });
    step = "stored paths";
    await rebase_records(to, from, to);
    step = "pointer";
    await write_location(user_data, { path: to, remove: from });
    await fs.rm(path.join(to, move_marker), { force: true });
    console.info(`[storage] moved the data folder from ${from} to ${to}`);
    return { root: to, moved_from: from };
  } catch (error) {
    console.error(`[storage] moving the data folder from ${from} to ${to} failed at the ${step} step, staying in ${from}:`, error);
    move_error = error_text(error);
    await write_location(user_data, { path: from });
    return { root: from, moved_from: null };
  }
};

const remove_old_root = async (user_data: string, root: string, old: string): Promise<void> => {
  if (overlapping(old, root) || path_within(old, user_data)) {
    console.error(`[storage] the old data folder ${old} overlaps the data folder ${root} or holds the app folder ${user_data}, it is not deleted`);
  } else {
    await retry_busy(`deleting the old data folder ${old}`, () => remove_tree(old));
    console.info(`[storage] deleted the old data folder ${old}`);
  }
  await write_location(user_data, { path: root });
};

export const resolve_data_root = async (user_data: string): Promise<ResolvedRoot> => {
  const location = await read_location(user_data);
  if (!location) {
    return { root: default_data_root(user_data), moved_from: null };
  }
  if (location.move_to) {
    return finish_move(user_data, location.path, location.move_to);
  }
  return { root: location.path, moved_from: null };
};

export const require_data_drive = async (root: string): Promise<void> => {
  try {
    await fs.stat(path.parse(root).root);
  } catch (error) {
    throw new Error(`Your data folder ${root} can't be reached. Connect the drive and start VantheaX again.`, { cause: error });
  }
};

let sweep: Promise<void> = Promise.resolve();

export const sweep_old_root = (user_data: string): Promise<void> => {
  sweep = read_location(user_data)
    .then((location) => (location?.remove ? remove_old_root(user_data, location.path, location.remove) : undefined))
    .catch((error: unknown) => console.error("[storage] deleting the old data folder failed, it is retried at the next start:", error));
  return sweep;
};

export const old_root_swept = (): Promise<void> => sweep;
