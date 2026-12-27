import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { commit_edit, prepare_write } from "../electron/project/edit.ts";

let root = "";

before(async () => {
  root = await fsp.mkdtemp(path.join(os.tmpdir(), "vx-publish-"));
});

after(async () => {
  await fsp.rm(root, { recursive: true, force: true });
});

for (const name of ["existing.txt", "new.txt"]) {
  test(`a save during staging wins over the prepared write to ${name}`, async (t) => {
    if (name === "existing.txt") {
      await fsp.writeFile(path.join(root, name), "previous");
    }
    const prepared = await prepare_write(root, name, "agent");
    const file = prepared.target.target;
    const write = fsp.writeFile;
    t.mock.method(fsp, "writeFile", async (...args: Parameters<typeof write>) => {
      await write(...args);
      if (String(args[0]).startsWith(file + ".")) {
        await write(file, "external");
      }
    });
    await assert.rejects(commit_edit(prepared), /changed on disk/);
    assert.equal(await fsp.readFile(file, "utf8"), "external");
    assert.equal((await fsp.readdir(root)).some((entry) => entry.endsWith(".tmp")), false);
  });
}

for (const changed of [true, false]) {
  test(`a busy rename retries only while the original still matches, changed = ${changed}`, async (t) => {
    const name = "retry.txt";
    await fsp.writeFile(path.join(root, name), "original");
    const prepared = await prepare_write(root, name, "agent");
    const file = prepared.target.target;
    const rename = fs.renameSync;
    let attempts = 0;
    t.mock.method(fs, "renameSync", (...args: Parameters<typeof rename>) => {
      if (String(args[1]) === file && ++attempts === 1) {
        if (changed) {
          fs.writeFileSync(file, "saved");
        }
        throw Object.assign(new Error("busy"), { code: "EBUSY" });
      }
      return rename(...args);
    });
    if (changed) {
      await assert.rejects(commit_edit(prepared), /changed on disk/);
    } else {
      await commit_edit(prepared);
    }
    assert.equal(attempts, changed ? 1 : 2);
    assert.equal(await fsp.readFile(file, "utf8"), changed ? "saved" : "agent");
    assert.equal((await fsp.readdir(root)).some((entry) => entry.endsWith(".tmp")), false);
  });
}

test("a stale edit does not recreate a removed parent after taking the directory lock", async (t) => {
  const parent = path.join(root, "vanished");
  await fsp.mkdir(parent);
  await fsp.writeFile(path.join(parent, "edit.txt"), "before");
  const prepared = await prepare_write(root, "vanished/edit.txt", "after");
  const realpath = fsp.realpath;
  t.mock.method(fsp, "realpath", async (dir: string) => {
    const resolved = await realpath(dir);
    if (dir === parent) await fsp.rm(parent, { recursive: true });
    return resolved;
  });
  await assert.rejects(commit_edit(prepared), /changed on disk/);
  await assert.rejects(fsp.access(parent), { code: "ENOENT" });
});

test("a file that is locked for reading for a moment is still written", async (t) => {
  await fsp.writeFile(path.join(root, "locked.txt"), "original");
  const prepared = await prepare_write(root, "locked.txt", "agent");
  const file = prepared.target.target;
  const read = fsp.readFile;
  let refused = 0;
  let staged = false;
  const write = fsp.writeFile;
  t.mock.method(fsp, "writeFile", async (...args: Parameters<typeof write>) => {
    await write(...args);
    staged ||= String(args[0]).startsWith(file + ".");
  });
  t.mock.method(fsp, "readFile", async (...args: Parameters<typeof read>) => {
    if (staged && String(args[0]) === file && refused < 2) {
      refused += 1;
      throw Object.assign(new Error("locked"), { code: "EBUSY" });
    }
    return read(...args);
  });
  await commit_edit(prepared);
  assert.equal(refused, 2);
  assert.equal(await read(file, "utf8"), "agent");
});
