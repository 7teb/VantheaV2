import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import type { ShellKind } from "../../shared/shell.ts";
import { kill_tree, kill_tree_sync } from "./process.ts";

const console_kill = `
const { spawn } = require("node:child_process");
const { getConsoleProcessList } = require(process.argv[1]).loadNativeModule("conpty_console_list").module;
const root = Number(process.argv[2]);
const found = new Set([root]);
const killed = new Set();
const not_killed = () => [...found].filter((pid) => !killed.has(pid));
const members = (pid) => {
  try {
    const list = getConsoleProcessList(pid);
    return found.size > 1 || list.includes(root) ? list : [];
  } catch {
    return [];
  }
};
const follow = () => {
  for (const pid of not_killed()) {
    const list = members(pid);
    if (list.length > 0) {
      list.reverse().filter((member) => member !== process.pid).forEach((member) => found.add(member));
      return;
    }
  }
};
const kill = async (pids) => {
  let running = true;
  const killer = spawn("taskkill.exe", [...pids.flatMap((pid) => ["/PID", String(pid)]), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
  killer.once("exit", () => (running = false));
  while (running) {
    follow();
    await new Promise(setImmediate);
  }
  follow();
  pids.forEach((pid) => killed.add(pid));
};
const run = async () => {
  follow();
  await kill(not_killed().filter((pid) => pid !== root).concat(root));
  while (not_killed().length > 0) {
    await kill(not_killed());
  }
};
run();
`;

const pending = new Map<number, ChildProcess>();

const console_kill_args = (pid: number): string[] => {
  const pty_utils = createRequire(import.meta.url).resolve("node-pty/lib/utils.js").replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
  return ["-e", console_kill, pty_utils, String(pid)];
};

const console_kill_options = () => ({ windowsHide: true, shell: false, stdio: "ignore" as const, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } });

const kill_console = (pid: number) => {
  const killer = spawn(process.execPath, console_kill_args(pid), console_kill_options());
  const settle = (failure: string | null) => {
    if (pending.delete(pid) && failure !== null) {
      console.warn(`[shell] ending the processes of the Git Bash command with pid ${pid} failed: ${failure}`);
      kill_tree(pid);
    }
  };
  pending.set(pid, killer);
  killer.once("error", (error) => settle(error.message));
  killer.once("exit", (code, signal) => settle(code === 0 ? null : `exit code ${code ?? signal}`));
};

const kill_console_sync = (pid: number) => {
  const result = spawnSync(process.execPath, console_kill_args(pid), { ...console_kill_options(), timeout: 5000 });
  if (result.status !== 0) {
    console.warn(`[shell] ending the processes of the Git Bash command with pid ${pid} failed: ${result.error?.message ?? `exit code ${result.status}`}`);
    kill_tree_sync(pid);
  }
};

export const kill_shell = (pid: number | null | undefined, shell: ShellKind) => {
  if (pid && shell === "bash") {
    kill_console(pid);
    return;
  }
  kill_tree(pid);
};

export const kill_shell_sync = (pid: number | null | undefined, shell: ShellKind) => {
  if (pid && shell === "bash") {
    kill_console_sync(pid);
    return;
  }
  kill_tree_sync(pid);
};

export const finish_kills_sync = () => {
  for (const [pid, killer] of pending) {
    pending.delete(pid);
    killer.kill();
    kill_console_sync(pid);
  }
};
