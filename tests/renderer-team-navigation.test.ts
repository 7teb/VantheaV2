import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { build } from "esbuild";
import type { AgentProfile, AgentSummary } from "../shared/ipc/work.ts";

const globals = ["window", "localStorage"];
const descriptors = new Map(globals.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
const calls: { name: string; args: unknown[] }[] = [];
let client: any;

const agent = (agent_id: string, profile: AgentProfile, status: "running" | "completed", lead_id?: string): AgentSummary => ({
  agent_id,
  chat_id: "chat-a",
  name: agent_id,
  description: "",
  topic: "",
  model: "model",
  effort: "high",
  profile,
  without_tools: [],
  runs: [{ run_id: `run_${agent_id}`, prompt: "task", status, started_at: "2026-12-03T08:00:00.000Z", ended_at: null, report: "", open_questions: 0 }],
  ...(lead_id ? { lead_id } : {}),
});

const agents = [
  agent("agent_lead", "lead", "completed"),
  agent("agent_member_run", "worker", "running", "agent_lead"),
  agent("agent_member_done", "explore", "completed", "agent_lead"),
  agent("agent_direct_run", "worker", "running"),
  agent("agent_direct_done", "worker", "completed"),
];

const ref = (agent_id: string) => ({ agent_id, run_id: `run_${agent_id}` });

before(async () => {
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined } });
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      innerWidth: 1440,
      setTimeout,
      clearTimeout,
      matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }),
      vx: {
        invoke: async (name: string, ...args: unknown[]) => {
          calls.push({ name, args });
          return name === "agents:list" ? agents : null;
        },
        on: () => () => undefined,
        send: (name: string, ...args: unknown[]) => calls.push({ name, args }),
      },
    },
  });
  const entry = [
    'export * from "./src/state/agent-team.ts";',
    'export { agents_store, close_agent_run, load_agents } from "./src/state/agents.ts";',
    'export { open_workflow } from "./src/state/workflows.ts";',
    'export { toggle_background_dock } from "./src/features/shell/docks.ts";',
    'export { close_dock, open_chat, ui_store } from "./src/state/ui.ts";',
  ].join("\n");
  const result = await build({ stdin: { contents: entry, resolveDir: process.cwd(), loader: "ts" }, bundle: true, platform: "browser", format: "esm", loader: { ".css": "empty" }, write: false, legalComments: "none", logLevel: "silent" });
  client = await import("data:text/javascript;base64," + Buffer.from(result.outputFiles[0].contents).toString("base64"));
  client.open_chat("chat-a", "D:/project");
  client.init_agent_team();
  await client.load_agents("chat-a");
});

after(() => {
  for (const name of globals) {
    const descriptor = descriptors.get(name);
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
});

beforeEach(() => {
  client.close_team();
  client.close_agent_run();
  client.close_dock();
  calls.length = 0;
});

const transcript = () => client.agents_store.get().transcript;

test("a lead row opens the lead's team panel instead of a transcript, also before the agent list knows the lead", () => {
  client.open_agent(ref("agent_lead"));
  assert.deepEqual(client.team_store.get(), { chat_id: "chat-a", lead_id: "agent_lead" });
  assert.equal(transcript(), null);
  assert.equal(client.ui_store.get().dock.kind, "background");
  client.close_team();
  client.open_agent(ref("agent_lead_unlisted"), true);
  assert.deepEqual(client.team_store.get(), { chat_id: "chat-a", lead_id: "agent_lead_unlisted" });
  assert.equal(calls.some((call) => call.name === "agents:run"), false);
});

test("opening a member sets its lead's team so Back returns to the team panel, and opening a direct agent clears an open team", () => {
  client.open_team(null);
  client.open_agent(ref("agent_member_done"));
  assert.deepEqual(client.team_store.get(), { chat_id: "chat-a", lead_id: "agent_lead" });
  assert.equal(transcript()?.agent_id, "agent_member_done");
  client.open_agent(ref("agent_direct_done"));
  assert.equal(client.team_store.get(), null);
  assert.equal(transcript()?.agent_id, "agent_direct_done");
  assert.deepEqual(
    calls.filter((call) => call.name === "agents:run").map((call) => call.args[0]),
    ["agent_member_done", "agent_direct_done"],
  );
});

test("the transcript button of a lead opens its transcript inside its team", () => {
  client.open_agent_transcript(ref("agent_lead"));
  assert.deepEqual(client.team_store.get(), { chat_id: "chat-a", lead_id: "agent_lead" });
  assert.equal(transcript()?.agent_id, "agent_lead");
});

test("stopping a lead's team cancels only the lead, stopping the main agent's team cancels each of its running agents", async () => {
  const lead = agents[0];
  assert.deepEqual(await client.stop_team(lead, agents.slice(1, 3)), { ok: true });
  assert.deepEqual(
    calls.filter((call) => call.name === "agents:cancel").map((call) => call.args[0]),
    ["agent_lead"],
  );
  calls.length = 0;
  assert.deepEqual(await client.stop_team(null, agents.slice(3)), { ok: true });
  assert.deepEqual(
    calls.filter((call) => call.name === "agents:cancel").map((call) => call.args[0]),
    ["agent_direct_run"],
  );
});

test("opening a workflow or the background panel from outside closes an open team", () => {
  client.open_team("agent_lead");
  client.open_workflow("wf_1");
  assert.equal(client.team_store.get(), null);
  client.open_team("agent_lead");
  client.close_dock();
  client.toggle_background_dock();
  assert.equal(client.team_store.get(), null);
  assert.equal(client.ui_store.get().dock.kind, "background");
});

test("switching to another chat closes an open team, so switching back does not show it again", () => {
  client.open_team("agent_lead");
  client.open_chat("chat-b", "D:/project");
  assert.equal(client.team_store.get(), null);
  client.open_chat("chat-a", "D:/project");
  assert.equal(client.team_store.get(), null);
});
