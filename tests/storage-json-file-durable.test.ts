import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { write_file_atomic, write_file_atomic_sync } from "../electron/storage/json-file.ts";

let dir = "";
const events: string[] = [];
const restore: (() => void)[] = [];

const watch = (target: Record<string, unknown>, key: string, label: string) => {
  const original = target[key] as (...args: unknown[]) => unknown;
  target[key] = function (this: unknown, ...args: unknown[]) {
    events.push(label);
    return original.apply(this, args);
  };
  restore.push(() => {
    target[key] = original;
  });
};

before(async () => {
  dir = await fsp.mkdtemp(path.join(os.tmpdir(), "vx-durable-"));
  const probe = await fsp.open(path.join(dir, "probe"), "w");
  const handle_methods = Object.getPrototypeOf(probe) as Record<string, unknown>;
  await probe.close();
  watch(handle_methods, "sync", "sync");
  watch(fs as unknown as Record<string, unknown>, "fsyncSync", "sync");
  watch(fs as unknown as Record<string, unknown>, "renameSync", "rename");
});

after(async () => {
  for (const undo of restore.reverse()) {
    undo();
  }
  await fsp.rm(dir, { recursive: true, force: true });
});

test("an atomic write flushes the new content to disk before it replaces the file, so a crash cannot leave a zero-filled file", async () => {
  events.length = 0;
  await write_file_atomic(path.join(dir, "chat.vxc"), Buffer.from("packed chat"));
  assert.deepEqual(events, ["sync", "rename"]);
  assert.equal(await fsp.readFile(path.join(dir, "chat.vxc"), "utf8"), "packed chat");
  events.length = 0;
  write_file_atomic_sync(path.join(dir, "settings.json"), "{}");
  assert.deepEqual(events, ["sync", "rename"]);
  assert.equal(await fsp.readFile(path.join(dir, "settings.json"), "utf8"), "{}");
});
