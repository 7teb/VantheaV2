import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test, type TestContext } from "node:test";
import { cancel_background, init_background, shutdown_background_sync, start_background } from "../electron/background/manager.ts";
import { git_bash_path, init_git_bash } from "../electron/shell/git-bash.ts";
import { system_probe } from "../electron/shell/git-bash-probe.ts";
import { run_shell } from "../electron/shell/run.ts";
import { writes_settled } from "../electron/storage/json-file.ts";

let root = "";
let data_file = "";

const worker = `const fs = require("node:fs");
fs.writeFileSync(process.argv[2], String(process.pid));
setInterval(() => fs.appendFileSync(process.argv[2] + ".beat", "x"), 50);
setTimeout(() => process.exit(0), 120000);
`;

const pid_in = (name: string): Promise<number> => fs.readFile(path.join(root, name), "utf8").then(Number, () => 0);

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const until = async (check: () => boolean | Promise<boolean>): Promise<boolean> => {
  for (let attempt = 0; attempt < 600; attempt += 1) {
    if (await check()) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return false;
};

const started = async (name: string): Promise<number> => {
  assert.equal(await until(async () => (await pid_in(name)) > 0), true, `${name} did not start`);
  return pid_in(name);
};

const running = (command: string, controller = new AbortController(), timeout_ms = 120_000) => ({
  controller,
  outcome: run_shell({ command, cwd: root, timeout_ms, signal: controller.signal, on_output: () => undefined, shell: "bash" }).then(
    (outcome) => outcome.kind === "exited" && outcome.timed_out,
    () => "stopped" as const,
  ),
});

const start_task = (name: string, command: string) =>
  start_background({ chat_id: "chat", turn_id: "turn", project_root: root, cwd: ".", name, command, shell: "bash" });

const needs_bash = (t: TestContext): boolean => {
  if (!git_bash_path()) {
    t.skip("Git Bash is not installed on this PC");
  }
  return git_bash_path() !== null;
};

const end_leftovers = async (...names: string[]) => {
  for (const name of names) {
    const pid = await pid_in(name);
    if (pid > 0 && alive(pid)) {
      process.kill(pid);
    }
  }
};

before(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "vx-bash-kill-"));
  data_file = path.join(root, "background.json");
  await fs.writeFile(path.join(root, "worker.cjs"), worker);
  await fs.writeFile(path.join(root, "work.sh"), '#!/usr/bin/env bash\nnode worker.cjs "$1"\necho finished >> "$1.end"\n');
  await init_git_bash(system_probe);
  await init_background({ data_file });
});

after(async () => {
  await writes_settled(data_file);
  await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

test("Stop ends every process of a Git Bash command and no process of another one", async (t) => {
  if (!needs_bash(t)) return;
  const names = ["other", "plain", "piped", "exec"];
  try {
    const other = running("./work.sh other 2>&1 | tail -3");
    const other_pid = await started("other");
    for (const [name, command] of [
      ["plain", "./work.sh plain"],
      ["piped", "cd . && FOO=1 env BAR=2 ./work.sh piped 2>&1 | tail -3; echo next >> piped.end"],
      ["exec", "exec ./work.sh exec"],
    ] as const) {
      const run = running(command);
      const pid = await started(name);
      run.controller.abort();
      assert.equal(await run.outcome, "stopped");
      assert.equal(await until(() => !alive(pid)), true, `${command} kept running after the stop`);
      await assert.rejects(fs.stat(path.join(root, `${name}.end`)), { code: "ENOENT" });
    }
    assert.equal(alive(other_pid), true);
    other.controller.abort();
    assert.equal(await until(() => !alive(other_pid)), true);
  } finally {
    await end_leftovers(...names);
  }
});

test("a timeout ends every process of a Git Bash command", async (t) => {
  if (!needs_bash(t)) return;
  try {
    const run = running("./work.sh slow | tail -3", undefined, 5000);
    assert.equal(await run.outcome, true);
    const pid = await pid_in("slow");
    assert.equal(pid === 0 || (await until(() => !alive(pid))), true, "the command kept running after the timeout");
  } finally {
    await end_leftovers("slow");
  }
});

test("cancelling a background task ends its Git Bash processes", async (t) => {
  if (!needs_bash(t)) return;
  try {
    const task = await start_task("server", "./work.sh server");
    const pid = await started("server");
    assert.equal(cancel_background(task.id).status, "cancelled");
    assert.equal(await until(() => !alive(pid)), true, "the task kept running after the cancel");
  } finally {
    await end_leftovers("server");
  }
});

test("quitting ends the Git Bash processes of running tasks and of a command stopped right before", async (t) => {
  if (!needs_bash(t)) return;
  try {
    await start_task("quit", "./work.sh quit");
    const run = running("./work.sh last | tail -3");
    const pids = [await started("quit"), await started("last")];
    run.controller.abort();
    shutdown_background_sync();
    assert.deepEqual(pids.map(alive), [false, false]);
  } finally {
    await end_leftovers("quit", "last");
  }
});
