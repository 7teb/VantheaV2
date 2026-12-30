import assert from "node:assert/strict";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { McpServerConfig, Settings, SettingsPatch } from "../shared/settings.ts";
import { remove_server, set_settings_access, shutdown_mcp, sync_mcp } from "../electron/mcp/servers.ts";
import { mcp_tools } from "../electron/tools/mcp/tools.ts";
import type { ToolContext } from "../electron/tools/types.ts";
import { answer, review_stub } from "./review-stub.ts";
import { tool_model } from "./tool-model.ts";

const fixture_dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "mcp");

const fixture: McpServerConfig = { command: process.execPath, args: [path.join(fixture_dir, "server.mjs")], cwd: fixture_dir, env: {}, enabled: true, skip_review: false };

let settings = { mcp_servers: {}, mcp_tools: {}, custom_instructions: "" } as unknown as Settings;

set_settings_access({
  get: () => settings,
  update: async (patch: SettingsPatch) => {
    const servers = Object.fromEntries(Object.entries({ ...settings.mcp_servers, ...patch.mcp_servers }).filter(([, value]) => value !== undefined));
    settings = { ...settings, mcp_servers: servers as Settings["mcp_servers"] };
  },
});

const context = (): ToolContext => ({
  chat_id: "chat-collide",
  turn_id: "turn",
  call_id: "call",
  project_root: fixture_dir,
  user_request: "ping the servers",
  mode: "full",
  profile: "main",
  model: tool_model,
  image_fit: [],
  settings,
  signal: new AbortController().signal,
  progress: () => undefined,
  approve: async () => ({ approved: true, grant: "once", feedback: "" }),
  side_model: async () => "",
  review: review_stub(Array.from({ length: 8 }, () => answer("allow"))),
  message_main: null, send_peer: null, context: () => ({ used: 0, limit: 0, compact_at: null }), request: () => ({ messages: [], tools: [] }),
});

const configure = async (...names: string[]) => {
  settings = { ...settings, mcp_servers: Object.fromEntries(names.map((name) => [name, fixture])) };
  await sync_mcp();
};

const server_behind = async (spec_name: string) => {
  const tool = mcp_tools().find((entry) => entry.spec.name === spec_name);
  assert.ok(tool, `${spec_name} is offered`);
  const result = await tool.execute(context(), {});
  return result.view?.kind === "mcp" ? result.view.server : null;
};

const names = () => mcp_tools().map((entry) => entry.spec.name);

after(() => {
  shutdown_mcp();
});

test("servers whose names collapse to the same prefix stay apart and the first one keeps its names", async () => {
  await configure("docs_a", "docs__a", "docs_a_2");
  assert.equal(new Set(names()).size, names().length);
  assert.equal(await server_behind("mcp__docs_a__ping"), "docs_a");
  assert.equal(await server_behind("mcp__docs_a_2__ping"), "docs_a_2");
  assert.equal(await server_behind("mcp__docs_a_3__ping"), "docs__a");
});

test("a colliding server that is added or removed later changes no other server's names", async () => {
  await configure();
  await configure("docs__a");
  assert.equal(await server_behind("mcp__docs_a__ping"), "docs__a");
  await configure("docs__a", "docs_a");
  assert.equal(await server_behind("mcp__docs_a__ping"), "docs__a");
  assert.equal(await server_behind("mcp__docs_a_2__ping"), "docs_a");
  await remove_server("docs__a");
  assert.equal(await server_behind("mcp__docs_a_2__ping"), "docs_a");
  assert.equal(names().includes("mcp__docs_a__ping"), false);
});
