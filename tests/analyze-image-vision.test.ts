import assert from "node:assert/strict";
import path from "node:path";
import { before, test } from "node:test";
import { pathToFileURL } from "node:url";
import { build, type Plugin } from "esbuild";
import type { Tool } from "../electron/tools/types.ts";
import { run_turn_loop } from "../electron/turn/loop.ts";
import { calls_of, end_status, scripted, tool_contents } from "./concurrent-kit.ts";
import { tool_model } from "./tool-model.ts";
import { harness } from "./turn-loop-harness.ts";

const electron_stub = "module.exports = { app: { getAppPath: () => process.cwd(), getPath: () => process.cwd() } };";

const bundle_url = pathToFileURL(path.join(process.cwd(), "tests", "analyze-image-vision.bundle.js")).href;

const main_stubs: Plugin = {
  name: "main-stubs",
  setup(builder) {
    builder.onResolve({ filter: /^electron$/ }, () => ({ path: "electron", namespace: "stub" }));
    builder.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: electron_stub, loader: "js" }));
  },
};

let main: { tools_for: (profile: "main", settings: unknown, model: typeof tool_model) => Tool[]; default_settings: () => unknown };

before(async () => {
  const entry = ['export { tools_for } from "./electron/tools/registry.ts";', 'export { default_settings } from "./electron/settings/validate.ts";'].join("\n");
  const result = await build({
    stdin: { contents: entry, resolveDir: process.cwd(), loader: "ts" },
    bundle: true,
    platform: "node",
    format: "esm",
    write: false,
    plugins: [main_stubs],
    define: { "import.meta.url": JSON.stringify(bundle_url) },
    banner: { js: `import { createRequire as bundle_require } from "node:module"; const require = bundle_require(${JSON.stringify(bundle_url)});` },
    logLevel: "silent",
  });
  main = await import("data:text/javascript;base64," + Buffer.from(result.outputFiles[0].contents).toString("base64"));
});

const offered = (vision: boolean) => new Set(main.tools_for("main", main.default_settings(), { ...tool_model, vision }).map((tool) => tool.spec.name));

test("analyze_image is offered only to models that cannot see images, view_image only to models that can", () => {
  const seeing = offered(true);
  const blind = offered(false);
  assert.deepEqual([seeing.has("analyze_image"), seeing.has("view_image")], [false, true]);
  assert.deepEqual([blind.has("analyze_image"), blind.has("view_image")], [true, false]);
});

test("a call to analyze_image that is not offered points the model to view_image instead of an unknown tool", async () => {
  const { stream, requests } = scripted(calls_of(["analyze_image"]));
  const h = harness(stream, []);
  await run_turn_loop(h.session, h.messages);
  assert.equal(end_status(h.events, "c0_0"), "failed");
  const text = tool_contents(requests[1] ?? [])[0] ?? "";
  assert.match(text, /Call view_image with the image's path instead/);
  assert.doesNotMatch(text, /Unknown tool/);
});
