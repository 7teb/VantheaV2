import { randomBytes } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { error_code, error_text } from "./coerce.ts";

export type JsonRead = { status: "ok"; value: unknown } | { status: "missing" } | { status: "corrupt"; error: string };

type FileData = string | Uint8Array;

type PublishGuard = { signal?: AbortSignal; check: () => Promise<void> };

type Waiter = { resolve: () => void; reject: (error: unknown) => void };

type FileQueue = { running: boolean; drained: Promise<void>; active: FileData | null; pending: { data: FileData; waiters: Waiter[] } | null };

const retry_codes = new Set(["EPERM", "EBUSY", "EACCES"]);

const rename_attempts = 8;

const queues = new Map<string, FileQueue>();

const generations = new Map<string, number>();

const temp_path = (file: string) => `${file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;

const retry_delay = (attempt: number) => 15 * 2 ** attempt;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const sleep_sync = (ms: number) => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
};

const strip_bom = (text: string): string => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

const rename_with_retry = async (from: string, to: string, superseded: () => boolean, guard?: PublishGuard): Promise<boolean> => {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await guard?.check();
      guard?.signal?.throwIfAborted();
      if (superseded()) {
        return false;
      }
      fs.renameSync(from, to);
      return true;
    } catch (error) {
      if (!retry_codes.has(error_code(error)) || attempt + 1 >= rename_attempts) {
        throw error;
      }
      await sleep(retry_delay(attempt));
    }
  }
};

const rename_with_retry_sync = (from: string, to: string) => {
  for (let attempt = 0; ; attempt += 1) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (error) {
      if (!retry_codes.has(error_code(error)) || attempt + 1 >= rename_attempts) {
        throw error;
      }
      sleep_sync(retry_delay(attempt));
    }
  }
};

const write_to_disk = async (file: string, data: FileData) => {
  await fsp.writeFile(file, data);
  const handle = await fsp.open(file, "r+");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
};

const write_to_disk_sync = (file: string, data: FileData) => {
  fs.writeFileSync(file, data);
  const fd = fs.openSync(file, "r+");
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
};

const write_once = async (file: string, data: FileData, guard?: PublishGuard) => {
  const generation = generations.get(file) ?? 0;
  const superseded = () => (generations.get(file) ?? 0) !== generation;
  const temp = temp_path(file);
  if (!guard) await fsp.mkdir(path.dirname(file), { recursive: true });
  try {
    await write_to_disk(temp, data);
    const renamed = await rename_with_retry(temp, file, superseded, guard);
    if (!renamed && guard) {
      throw new Error(`Another write superseded the edit to ${file}`);
    }
    if (!renamed) {
      await fsp.rm(temp, { force: true });
    }
  } catch (error) {
    await fsp.rm(temp, { force: true });
    throw error;
  }
};

export const write_checked_file = (file: string, data: FileData, guard: PublishGuard) => write_once(file, data, guard);

const drain = async (file: string, queue: FileQueue) => {
  queue.running = true;
  while (queue.pending) {
    const job = queue.pending;
    queue.pending = null;
    queue.active = job.data;
    try {
      await write_once(file, job.data);
      for (const waiter of job.waiters) {
        waiter.resolve();
      }
    } catch (error) {
      for (const waiter of job.waiters) {
        waiter.reject(new Error(`writing ${file} failed: ${error_text(error)}`, { cause: error }));
      }
    }
  }
  queue.running = false;
  queue.active = null;
  queues.delete(file);
};

export const write_file_atomic = (file: string, data: FileData): Promise<void> =>
  new Promise((resolve, reject) => {
    const queue = queues.get(file) ?? { running: false, drained: Promise.resolve(), active: null, pending: null };
    queues.set(file, queue);
    if (queue.pending) {
      queue.pending.data = data;
      queue.pending.waiters.push({ resolve, reject });
    } else {
      queue.pending = { data, waiters: [{ resolve, reject }] };
    }
    if (!queue.running) {
      queue.drained = drain(file, queue);
    }
  });

export const writes_settled = (file: string): Promise<void> => queues.get(file)?.drained ?? Promise.resolve();

export const write_json = (file: string, value: unknown): Promise<void> => write_file_atomic(file, JSON.stringify(value, null, 2));

export const write_file_atomic_sync = (file: string, data: FileData) => {
  generations.set(file, (generations.get(file) ?? 0) + 1);
  const queue = queues.get(file);
  const superseded = queue?.pending?.waiters ?? [];
  if (queue) {
    queue.pending = null;
    queue.active = null;
  }
  const temp = temp_path(file);
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    write_to_disk_sync(temp, data);
    rename_with_retry_sync(temp, file);
  } catch (error) {
    fs.rmSync(temp, { force: true });
    for (const waiter of superseded) {
      waiter.reject(error);
    }
    throw error;
  }
  for (const waiter of superseded) {
    waiter.resolve();
  }
};

export const write_json_sync = (file: string, value: unknown) => write_file_atomic_sync(file, JSON.stringify(value, null, 2));

export const flush_pending_sync = () => {
  for (const [file, queue] of [...queues]) {
    const data = queue.pending?.data ?? queue.active;
    if (data === null) {
      continue;
    }
    try {
      write_file_atomic_sync(file, data);
    } catch (error) {
      console.error(`[storage] flushing ${file} on quit failed:`, error);
    }
  }
};

export const read_json = async (file: string): Promise<JsonRead> => {
  let raw: string;
  try {
    raw = await fsp.readFile(file, "utf8");
  } catch (error) {
    if (error_code(error) === "ENOENT") {
      return { status: "missing" };
    }
    throw error;
  }
  try {
    return { status: "ok", value: JSON.parse(strip_bom(raw)) };
  } catch (error) {
    return { status: "corrupt", error: error_text(error) };
  }
};

export const keep_corrupt = async (file: string): Promise<string> => {
  const target = `${file}.corrupt-${Date.now()}`;
  await fsp.copyFile(file, target);
  return target;
};

export const sweep_tmp = async (dirs: string[]): Promise<number> => {
  let removed = 0;
  for (const dir of dirs) {
    let names: fs.Dirent[];
    try {
      names = await fsp.readdir(dir, { withFileTypes: true });
    } catch (error) {
      if (error_code(error) === "ENOENT") {
        continue;
      }
      throw error;
    }
    for (const entry of names) {
      if (!entry.isFile() || !/\.[1-9]\d*\.[a-f0-9]{8}\.tmp$/.test(entry.name)) {
        continue;
      }
      await fsp.rm(path.join(dir, entry.name), { force: true });
      removed += 1;
    }
  }
  return removed;
};
