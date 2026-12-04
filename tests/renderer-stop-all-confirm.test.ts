import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { AgentSummary } from "../shared/ipc/work.ts";
import { bundle, install_dom, stub_components, type FakeElement } from "./dom-kit.ts";

const cancelled: string[] = [];
let client: any;
let container: FakeElement;
let root: any;
let restore = () => {};

const agent = (agent_id: string, status: "running" | "completed"): AgentSummary => ({
  agent_id,
  chat_id: "chat-a",
  name: agent_id,
  description: "",
  topic: "",
  model: "model",
  effort: "",
  profile: "worker",
  without_tools: [],
  runs: [{ run_id: `run_${agent_id}`, prompt: "task", status, started_at: "2026-12-03T08:00:00.000Z", ended_at: null, report: "", open_questions: 0 }],
});

const press = (element: FakeElement | undefined) => {
  assert.ok(element);
  const key = Object.keys(element).find((name) => name.startsWith("__reactProps$"));
  assert.ok(key);
  client.flushSync(() => (element as unknown as Record<string, { onClick: () => void }>)[key].onClick());
};

const dialog = () => container.matching((element) => element.getAttribute("data-stub") === "StopAllDialog")[0];

const stop_button = (label: string) => container.matching((element) => element.nodeName === "BUTTON" && element.getAttribute("aria-label") === label)[0];

before(async () => {
  const dom = install_dom({
    invoke: async (name: string, ...args: unknown[]) => {
      if (name === "agents:cancel") {
        cancelled.push(String(args[0]));
      }
      return undefined;
    },
    on: () => () => {},
    send: () => {},
  });
  restore = dom.restore;
  client = await bundle(
    ['export { createElement } from "react";', 'export { flushSync } from "react-dom";', 'export { createRoot } from "react-dom/client";', 'export { TeamEntry } from "./src/features/docks/agents/TeamEntry.tsx";'],
    [
      stub_components("TeamEntry.tsx", {
        StopAllDialog: 'import { createElement } from "react"; export const StopAllDialog = (props) => createElement("div", { "data-stub": "StopAllDialog", "data-open": String(props.open), "data-running": String(props.running), onClick: props.on_confirm });',
      }),
    ],
  );
  container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  root = client.createRoot(container);
});

after(() => {
  root?.unmount();
  restore();
});

test("stopping all agents of the main agent asks first and stops only the running ones after the confirmation", async () => {
  const members = [agent("agent_running", "running"), agent("agent_done", "completed")];
  client.flushSync(() => root.render(client.createElement(client.TeamEntry, { lead: null, members, now: Date.parse("2026-12-03T08:01:00.000Z") })));
  assert.equal(dialog()?.getAttribute("data-open"), "false");
  press(stop_button("Stop all agents"));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(cancelled, []);
  assert.equal(dialog()?.getAttribute("data-open"), "true");
  assert.equal(dialog()?.getAttribute("data-running"), "1");
  press(dialog());
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(cancelled, ["agent_running"]);
});

test("a lead's team stops at once without asking", async () => {
  cancelled.length = 0;
  const lead = { ...agent("agent_lead", "running"), profile: "lead" as const };
  client.flushSync(() => root.render(client.createElement(client.TeamEntry, { lead, members: [agent("agent_member", "running")], now: Date.parse("2026-12-03T08:01:00.000Z") })));
  assert.equal(dialog(), undefined);
  press(stop_button("Stop team"));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(cancelled, ["agent_lead"]);
});
