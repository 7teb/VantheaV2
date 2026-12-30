import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import { build, type Plugin } from "esbuild";
import type { ModelCatalog } from "../shared/models.ts";
import type { ReviewModelCall } from "../electron/tools/types.ts";

const electron_stub =
  "export const app = { getAppPath: () => process.cwd(), getPath: () => process.cwd() }; export const ipcMain = { handle() {}, on() {} }; export const Menu = {}; export const BrowserWindow = class {}; export const shell = {}; export const nativeImage = {}; export const safeStorage = {};";

const main_stubs: Plugin = {
  name: "main-stubs",
  setup(builder) {
    builder.onResolve({ filter: /^electron$/ }, () => ({ path: "electron", namespace: "stub" }));
    builder.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: electron_stub, loader: "js" }));
  },
};

const exports = [
  'export { git_text_room } from "./electron/side/git-text.ts";',
  'export { review_call } from "./electron/side/review.ts";',
  'export { model_catalog } from "./electron/model/catalog-file.ts";',
  'export { init_settings, update_settings } from "./electron/settings/store.ts";',
];

const luna = "openai/gpt-6-luna";

const bundle_url = pathToFileURL(path.join(process.cwd(), "tests", "side-room.bundle.js")).href;

let main: {
  git_text_room: (system: string) => Promise<number>;
  review_call: ReviewModelCall;
  model_catalog: () => Promise<ModelCatalog>;
  init_settings: (options: unknown) => Promise<void>;
  update_settings: (patch: Record<string, unknown>) => Promise<unknown>;
};
let root = "";

before(async () => {
  const built = await build({
    stdin: { contents: exports.join("\n"), resolveDir: process.cwd(), loader: "ts" },
    bundle: true,
    platform: "node",
    format: "esm",
    write: false,
    plugins: [main_stubs],
    external: ["@anthropic-ai/claude-agent-sdk"],
    define: { "import.meta.url": JSON.stringify(bundle_url) },
    banner: { js: `import { createRequire as bundle_require } from "node:module"; const require = bundle_require(${JSON.stringify(bundle_url)});` },
    logLevel: "silent",
  });
  main = await import("data:text/javascript;base64," + Buffer.from(built.outputFiles[0].contents).toString("base64"));
  root = await fs.mkdtemp(path.join(os.tmpdir(), "vx-tmp-side-room-"));
  await main.init_settings({
    files: { settings: path.join(root, "settings.json"), secrets: path.join(root, "secrets.json"), legacy_settings: path.join(root, "legacy.json") },
    codec: { available: () => true, encrypt: (plain: string) => plain, decrypt: (cipher: string) => cipher },
    on_change: () => undefined,
  });
  await main.update_settings({ billing: "chatgpt", review: { model: luna, route: "plan" } });
});

after(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

test("a small context limit leaves the review and the Git texts on the ChatGPT plan the whole chosen window for the prompt", async () => {
  for (const limit of [128000, 64000, 32000]) {
    await main.update_settings({ model_context: { [luna]: { limit, compact_percent: 80 } } });
    assert.equal(await main.review_call.prompt_room?.(), limit);
    assert.equal(await main.git_text_room(""), limit);
  }
});

test("without a limit the output of the model still has its place in the window", async () => {
  await main.update_settings({ model_context: { [luna]: { limit: null, compact_percent: 80 } } });
  const model = (await main.model_catalog()).models.find((entry) => entry.id === luna);
  assert.ok(model);
  assert.equal(await main.review_call.prompt_room?.(), model.context_length - model.max_output);
  assert.equal(await main.git_text_room(""), model.context_length - model.max_output);
});
