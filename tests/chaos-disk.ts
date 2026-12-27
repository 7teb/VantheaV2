import native_fs from "node:fs";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { mock } from "node:test";
import zlib from "node:zlib";

export type Random = { below: (limit: number) => number; chance: (share: number) => boolean; pick: <Item>(items: Item[]) => Item };

type Files = Map<string, { bytes: Buffer; modified_ms: number }>;

type Job = { name: string; run: () => void };

export const seeded = (seed: number): Random => {
  let state = (seed * 2654435761) >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
  const below = (limit: number) => Math.floor(next() * limit);
  return { below, chance: (share) => next() < share, pick: (items) => items[below(items.length)]! };
};

const disk_error = (code: string, name: string) => Object.assign(new Error(`${code}: ${name}`), { code });

const real_immediate = setImmediate;

export const settle_microtasks = () => new Promise<void>((resolve) => real_immediate(resolve));

let random = seeded(1);
let files: Files = new Map();
let jobs: Job[] = [];
let fault_share = 0;

const maybe_fail = (codes: string[], name: string) => {
  if (fault_share && random.chance(fault_share)) {
    throw disk_error(random.pick(codes), name);
  }
};

const queued = <Value>(name: string, effect: () => Value): Promise<Value> =>
  new Promise((resolve, reject) => {
    jobs.push({
      name,
      run: () => {
        try {
          resolve(effect());
        } catch (error) {
          reject(error);
        }
      },
    });
  });

const required = (file: string) => {
  const entry = files.get(file);
  if (!entry) {
    throw disk_error("ENOENT", file);
  }
  return entry;
};

const write = (file: string, data: string | Uint8Array) => {
  files.set(file, { bytes: Buffer.from(data as Uint8Array), modified_ms: Date.now() });
};

const names_in = (dir: string) => [...files.keys()].filter((file) => file.startsWith(`${dir}\\`) || file.startsWith(`${dir}/`)).map((file) => file.slice(dir.length + 1));

const async_disk = {
  mkdir: (dir: string) => queued(`mkdir ${dir}`, () => undefined),
  writeFile: (file: string, data: string | Uint8Array) =>
    queued(`write ${file}`, () => {
      maybe_fail(["ENOSPC", "EIO"], file);
      write(file, data);
    }),
  open: (file: string) => queued(`open ${file}`, () => (required(file), { sync: () => queued(`sync ${file}`, () => undefined), close: async () => undefined })),
  rm: (file: string, options?: { force?: boolean }) =>
    queued(`rm ${file}`, () => {
      if (!file.endsWith(".tmp")) maybe_fail(["EBUSY", "EPERM"], file);
      if (!options?.force) required(file);
      files.delete(file);
    }),
  unlink: (file: string) =>
    queued(`unlink ${file}`, () => {
      maybe_fail(["EBUSY", "EPERM"], file);
      required(file);
      files.delete(file);
    }),
  readFile: (file: string, encoding?: string) =>
    queued(`read ${file}`, () => {
      const { bytes } = required(file);
      return encoding ? bytes.toString("utf8") : Buffer.from(bytes);
    }),
  readdir: (dir: string, options?: { withFileTypes?: boolean }) =>
    queued(`readdir ${dir}`, () => names_in(dir).map((name) => (options?.withFileTypes ? { name, isFile: () => true } : name))),
  stat: (file: string) =>
    queued(`stat ${file}`, () => {
      const entry = required(file);
      return { mtimeMs: entry.modified_ms, size: entry.bytes.length, isFile: () => true };
    }),
  access: (file: string) => queued(`access ${file}`, () => void required(file)),
  copyFile: (from: string, to: string) => queued(`copy ${from}`, () => write(to, required(from).bytes)),
};

const open_files = new Map<number, string>();

const sync_disk = {
  renameSync: (from: string, to: string) => {
    maybe_fail(["EBUSY", "EPERM", "EBUSY", "ENOSPC"], to);
    const entry = required(from);
    files.set(to, entry);
    files.delete(from);
  },
  mkdirSync: () => undefined,
  writeFileSync: write,
  openSync: (file: string) => {
    required(file);
    open_files.set(open_files.size + 1, file);
    return open_files.size;
  },
  fsyncSync: () => undefined,
  closeSync: () => undefined,
  rmSync: (file: string) => void files.delete(file),
};

const originals = (source: object, patched: object) => Object.fromEntries(Object.keys(patched).map((name) => [name, Reflect.get(source, name)]));

const real_async = originals(fs, async_disk);
const real_sync = originals(native_fs, sync_disk);
const { brotliCompress, brotliDecompress } = zlib;

type Coded = (error: Error | null, result: Buffer) => void;

const later = (name: string, work: () => Buffer, done: Coded) => {
  void queued(name, work).then((result) => done(null, result), (error) => done(error, Buffer.alloc(0)));
};

let active = false;

zlib.brotliCompress = ((bytes: Buffer, options: zlib.BrotliOptions, done: Coded) => (active ? later("compress", () => zlib.brotliCompressSync(bytes, options), done) : brotliCompress(bytes, options, done))) as typeof brotliCompress;
zlib.brotliDecompress = ((bytes: Buffer, done: Coded) => (active ? later("decompress", () => zlib.brotliDecompressSync(bytes), done) : brotliDecompress(bytes, done))) as typeof brotliDecompress;
syncBuiltinESMExports();

export const start_disk = (source: Random) => {
  random = source;
  files = new Map();
  jobs = [];
  fault_share = 0;
  active = true;
  Object.assign(fs, async_disk);
  Object.assign(native_fs, sync_disk);
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.parse("2026-01-01T00:00:00Z") });
};

export const stop_disk = () => {
  active = false;
  Object.assign(fs, real_async);
  Object.assign(native_fs, real_sync);
  mock.timers.reset();
};

export const set_faults = (share: number) => {
  fault_share = share;
};

export const has_file = (file: string) => files.has(file);

export const copy_files = (): Files => new Map(files);

export const use_files = (next: Files) => {
  files = next;
};

export const run_one_job = async (): Promise<string | null> => {
  const [job] = jobs.length ? jobs.splice(random.below(jobs.length), 1) : [];
  job?.run();
  await settle_microtasks();
  return job?.name ?? null;
};

export const pass_time = async (ms: number) => {
  mock.timers.tick(ms);
  await settle_microtasks();
};

export const drain_disk = async (busy: () => boolean) => {
  for (let idle = 0; idle < 6; ) {
    if ((await run_one_job()) !== null) {
      idle = 0;
      continue;
    }
    await pass_time(2500);
    idle = jobs.length || busy() ? 0 : idle + 1;
  }
};
