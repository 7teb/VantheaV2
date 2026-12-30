import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { collect_changes, max_change_paths, watch_tree, type TreeChange } from "../electron/project/watch.ts";

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

let root = "";

before(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "vx-watch-"));
  await fs.mkdir(path.join(root, "src"));
  await fs.mkdir(path.join(root, "node_modules"));
});

after(async () => {
  await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

test("a burst of events becomes one change with normalized, deduplicated paths", async () => {
  const flushed: TreeChange[] = [];
  const collector = collect_changes((change) => flushed.push(change), { delay_ms: 30, max_wait_ms: 500 });
  collector.add("src\\main.ts");
  collector.add("src/main.ts");
  collector.add("src\\util\\");
  await sleep(10);
  assert.deepEqual(flushed, []);
  await sleep(60);
  assert.deepEqual(flushed, [{ paths: ["src/main.ts", "src/util"], overflow: false }]);
  collector.close();
});

test("events under ignored folders never reach the renderer", async () => {
  const flushed: TreeChange[] = [];
  const collector = collect_changes((change) => flushed.push(change), { delay_ms: 20, max_wait_ms: 200 });
  collector.add("node_modules\\pkg\\index.js");
  collector.add(".git/index.lock");
  collector.add("packages/app/dist/out.js");
  await sleep(60);
  assert.deepEqual(flushed, []);
  collector.add("packages/app/src/out.ts");
  await sleep(60);
  assert.deepEqual(flushed, [{ paths: ["packages/app/src/out.ts"], overflow: false }]);
  collector.close();
});

test("an unnamed event or too many paths turn into an overflow", async () => {
  const flushed: TreeChange[] = [];
  const collector = collect_changes((change) => flushed.push(change), { delay_ms: 20, max_wait_ms: 200 });
  collector.add(null);
  collector.add("a.txt");
  await sleep(60);
  for (let index = 0; index <= max_change_paths; index += 1) {
    collector.add(`file${index}.txt`);
  }
  await sleep(60);
  assert.deepEqual(flushed, [
    { paths: [], overflow: true },
    { paths: [], overflow: true },
  ]);
  collector.close();
});

test("a steady stream still flushes after the maximum wait", async () => {
  const flushed: TreeChange[] = [];
  const collector = collect_changes((change) => flushed.push(change), { delay_ms: 40, max_wait_ms: 100 });
  const started = Date.now();
  while (Date.now() - started < 220) {
    collector.add("log.txt");
    await sleep(10);
  }
  assert.ok(flushed.length >= 1, `expected a flush during the stream, got ${flushed.length}`);
  collector.close();
});

test("closing drops pending changes", async () => {
  const flushed: TreeChange[] = [];
  const collector = collect_changes((change) => flushed.push(change), { delay_ms: 20, max_wait_ms: 200 });
  collector.add("a.txt");
  collector.close();
  await sleep(60);
  assert.deepEqual(flushed, []);
});

test("the tree watcher reports file changes on disk until it is closed", async () => {
  const flushed: TreeChange[] = [];
  const watcher = watch_tree(root, (change) => flushed.push(change), { delay_ms: 50, max_wait_ms: 400 });
  try {
    await sleep(50);
    await fs.writeFile(path.join(root, "src", "created.ts"), "export {};\n");
    await fs.writeFile(path.join(root, "node_modules", "ignored.js"), "");
    for (let waited = 0; waited < 3000 && flushed.length === 0; waited += 50) {
      await sleep(50);
    }
    const paths = flushed.flatMap((change) => change.paths);
    assert.ok(paths.includes("src/created.ts"), JSON.stringify(flushed));
    assert.ok(!paths.some((entry) => entry.startsWith("node_modules")), JSON.stringify(flushed));
  } finally {
    watcher.close();
  }
  const count = flushed.length;
  await fs.writeFile(path.join(root, "after-close.ts"), "");
  await sleep(200);
  assert.equal(flushed.length, count);
});

const until = async (done: () => boolean) => {
  for (let waited = 0; waited < 5000 && !done(); waited += 20) {
    await sleep(20);
  }
  assert.ok(done(), "nothing happened within 5 s");
};

for (const deleted of ["project", "folder/project"]) {
  test(`a deleted watched folder ends its events, and it is followed again once it is back (${deleted})`, async () => {
    const base = path.join(root, deleted.replace("/", "-"));
    const project = path.join(base, deleted);
    await fs.mkdir(path.join(project, "src"), { recursive: true });
    const flushed: TreeChange[] = [];
    const tapped: (string | null)[] = [];
    let failures = 0;
    const watcher = watch_tree(project, (change) => flushed.push(change), { delay_ms: 30, max_wait_ms: 200 }, { path: (_event, relative) => tapped.push(relative), failed: () => (failures += 1) });
    try {
      await sleep(50);
      await fs.rm(path.join(base, deleted.split("/")[0]), { recursive: true });
      await until(() => flushed.some((change) => change.overflow));
      await sleep(200);
      const events = tapped.length;
      assert.ok(events < 50, `${events} events for one deleted folder`);
      assert.equal(tapped.some((relative) => relative !== null && path.isAbsolute(relative)), false);
      await sleep(200);
      assert.equal(tapped.length, events);
      flushed.length = 0;
      await fs.mkdir(path.join(project, "src"), { recursive: true });
      await until(() => flushed.some((change) => change.overflow));
      await fs.writeFile(path.join(project, "src", "back.ts"), "export {};\n");
      await until(() => flushed.some((change) => change.paths.includes("src/back.ts")));
      assert.ok(tapped.includes(path.join("src", "back.ts")));
      assert.equal(failures, 0);
    } finally {
      watcher.close();
    }
    const count = flushed.length;
    await fs.rm(project, { recursive: true });
    await fs.mkdir(project);
    await sleep(200);
    assert.equal(flushed.length, count);
  });
}

test("a closed watcher stays closed while its deleted folder is missing", async () => {
  const project = path.join(root, "closed-while-missing");
  await fs.mkdir(project);
  const flushed: TreeChange[] = [];
  const watcher = watch_tree(project, (change) => flushed.push(change), { delay_ms: 30, max_wait_ms: 200 });
  await sleep(50);
  await fs.rm(project, { recursive: true });
  await until(() => flushed.length > 0);
  watcher.close();
  const count = flushed.length;
  await fs.mkdir(project);
  await fs.writeFile(path.join(project, "a.ts"), "");
  await sleep(200);
  assert.equal(flushed.length, count);
});
