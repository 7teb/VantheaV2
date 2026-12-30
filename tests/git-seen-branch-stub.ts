export { app, handlers, ipcMain, main_window, net, parse_scope, require_root, sent, trusted_event } from "./git-actions-ipc-stub.ts";

type Output = { code: number; stdout: Buffer; stderr: string };

export const gh = { created: [] as string[][], before_status: (): unknown => undefined };

const repo = { host: "github.com", owner: "o", name: "r" };

export const github_service = {
  bound_target: () => ({ target: { remote: "origin" }, data: { repo, default_branch: "main" } }),
  cli_status: async () => {
    await gh.before_status();
    return { kind: "found", exe: "gh.exe", accounts: [] };
  },
  refresh: () => undefined,
};

export const cli_of = () => ({ state: "ready", version: null });

export const run_gh = async (_exe: string, args: string[]): Promise<Output> => {
  gh.created.push(args);
  return { code: 0, stdout: Buffer.from("https://github.com/o/r/pull/7\n"), stderr: "" };
};
