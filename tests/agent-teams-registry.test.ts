import assert from "node:assert/strict";
import path from "node:path";
import { before, test } from "node:test";
import { pathToFileURL } from "node:url";
import { build, type Plugin } from "esbuild";
import type { Tool, ToolProfile } from "../electron/tools/types.ts";
import { tool_model } from "./tool-model.ts";

const electron_stub = "module.exports = { app: { getAppPath: () => process.cwd(), getPath: () => process.cwd() } };";

const bundle_url = pathToFileURL(path.join(process.cwd(), "tests", "agent-teams-registry.bundle.js")).href;

const main_stubs: Plugin = {
  name: "main-stubs",
  setup(builder) {
    builder.onResolve({ filter: /^electron$/ }, () => ({ path: "electron", namespace: "stub" }));
    builder.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: electron_stub, loader: "js" }));
  },
};

let main: { tools_for: (profile: ToolProfile, settings: unknown, model: typeof tool_model) => Tool[]; default_settings: () => unknown };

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

const offered = (profile: ToolProfile): Tool[] => main.tools_for(profile, main.default_settings(), tool_model);

const names = (profile: ToolProfile): string[] => offered(profile).map((tool) => tool.spec.name);

const team_tools = ["deploy_agent", "deploy_agents", "continue_agent", "cancel_agent", "message_agent"];

test("a lead gets every worker tool plus the team tools, and none of the main agent's own tools", () => {
  const lead = names("lead");
  for (const name of names("worker")) {
    assert.ok(lead.includes(name), name);
  }
  for (const name of team_tools) {
    assert.ok(lead.includes(name), name);
  }
  for (const name of ["ask_user", "run_workflow", "stop_workflow", "remember", "forget", "add_mcp_server"]) {
    assert.equal(lead.includes(name), false, name);
  }
  assert.deepEqual(lead.filter((name) => name.startsWith("browser_") || name.startsWith("computer_")), []);
});

test("explore and worker agents get no tool that deploys or directs agents", () => {
  for (const profile of ["explore", "worker"] as const) {
    const own = names(profile);
    for (const name of team_tools) {
      assert.equal(own.includes(name), false, `${profile} ${name}`);
    }
  }
});

const deploy_enum = (profile: ToolProfile): unknown => {
  const deploys = offered(profile).filter((tool) => tool.spec.name === "deploy_agent");
  assert.equal(deploys.length, 1, profile);
  const properties = deploys[0]?.spec.parameters.properties as Record<string, { enum?: string[] }>;
  return properties.profile?.enum;
};

test("the main agent's deploy_agent offers profile lead, the lead's offers only explore and worker", () => {
  assert.deepEqual(deploy_enum("main"), ["explore", "worker", "lead"]);
  assert.deepEqual(deploy_enum("lead"), ["explore", "worker"]);
});
