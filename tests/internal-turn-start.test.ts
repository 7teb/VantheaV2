import assert from "node:assert/strict";
import { test } from "node:test";
import { build, type Plugin } from "esbuild";

const stubs: Record<string, string> = {
  electron:
    "export const app = { getAppPath: () => process.cwd(), getPath: () => process.cwd() }; export const ipcMain = { handle() {}, on() {} }; export const Menu = {}; export const BrowserWindow = class {}; export const shell = {}; export const nativeImage = {};",
  drive: "export const drive = async () => {};",
};

const main_stubs: Plugin = {
  name: "main-stubs",
  setup(builder) {
    builder.onResolve({ filter: /^electron$/ }, () => ({ path: "electron", namespace: "stub" }));
    builder.onResolve({ filter: /[\\/]drive\.ts$/ }, () => ({ path: "drive", namespace: "stub" }));
    builder.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({ contents: stubs[args.path], loader: "js" }));
  },
};

test("an automatic turn answers null only for a busy chat and throws when it cannot start", async () => {
  const result = await build({
    stdin: { contents: ['export { start_internal_turn } from "./electron/turn/run.ts";', 'export { release_chat, reserve_chat } from "./electron/turn/active.ts";'].join("\n"), resolveDir: process.cwd(), loader: "ts" },
    bundle: true,
    platform: "node",
    format: "esm",
    write: false,
    plugins: [main_stubs],
    logLevel: "silent",
  });
  const main = await import("data:text/javascript;base64," + Buffer.from(result.outputFiles[0].contents).toString("base64"));
  assert.equal(main.reserve_chat("busy"), true);
  assert.equal(await main.start_internal_turn("busy", "agent_report", "done"), null);
  main.release_chat("busy");
  await assert.rejects(main.start_internal_turn("missing", "agent_report", "done"), /chat missing/);
});
