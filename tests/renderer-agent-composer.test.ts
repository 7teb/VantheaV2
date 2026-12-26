import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { bundle, install_dom, stub_components, type FakeElement } from "./dom-kit.ts";

const calls: { name: string; args: unknown[] }[] = [];
const listeners = new Map<string, (payload: unknown) => void>();
let delivers = true;
let client: any;
let container: FakeElement;
let root: any;
let restore = () => {};

const act = (work: () => void) => client.flushSync(work);

const props = (element: FakeElement): any => (element as any)[Object.keys(element).find((key) => key.startsWith("__reactProps$"))!];

const by_class = (name: string) => container.matching((element) => element.className.split(" ").includes(name));

const area = () => container.matching((element) => element.tagName === "TEXTAREA")[0];

const run = { agent_id: "g1", run_id: "r1" };

const agents = (status: string) => [{ agent_id: "g1", chat_id: "c1", name: "Mira", runs: [{ run_id: "r1", prompt: "", status, started_at: "2026-12-26T10:00:00.000Z", ended_at: null, report: "", open_questions: 0 }] }];

const show = (steps: unknown[] = [], status = "running") =>
  act(() =>
    root.render(
      client.createElement(client.TranscriptPanel, {
        agents: agents(status),
        now: Date.parse("2026-12-26T10:01:00.000Z"),
        entry: { ...run, chat_id: "c1", request: 1, status: "ready", transcript: { ...run, name: "Mira", prompt: "", report: "", started_at: "2026-12-26T10:00:00.000Z", status: status === "running" ? "streaming" : "stopped", steps, reasoning_details: [], retry: null, error: null, context: null, last_seq: 0, ended_at: null } },
      }),
    ),
  );

const bubbles = () => by_class("agent-own-message").map((element) => [element.matching((part) => part.className === "user-bubble")[0]?.textContent, element.matching((part) => part.className === "agent-own-status")[0]?.getAttribute("data-status") ?? null]);

const steer = (steer_id: string, text: string) => ({ id: `steer:${steer_id}`, round: 1, kind: "steer", text, steer_id });

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const send = async (text: string) => {
  act(() => props(area()).onChange({ target: { value: text } }));
  act(() => props(area()).onKeyDown({ key: "Enter", shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, nativeEvent: { isComposing: false }, preventDefault() {} }));
  await settle();
  act(() => undefined);
  return calls.findLast((call) => call.name === "agents:message")?.args[3] as string;
};

before(async () => {
  const dom = install_dom({
    invoke: async (name: string, ...args: unknown[]) => {
      calls.push({ name, args });
      return name === "agents:message" ? delivers : undefined;
    },
    on: (name: string, listener: (payload: unknown) => void) => {
      listeners.set(name, listener);
      return () => {};
    },
    send: () => {},
  } as never);
  restore = dom.restore;
  client = await bundle(
    [
      'export { createElement } from "react";',
      'export { flushSync } from "react-dom";',
      'export { createRoot } from "react-dom/client";',
      'export { TranscriptPanel } from "./src/features/docks/agents/TranscriptPanel.tsx";',
      'export { agent_messages_store, init_agent_messages } from "./src/state/agent-messages.ts";',
    ],
    [stub_components("TranscriptPanel.tsx", {})],
  );
  client.init_agent_messages();
  container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  root = client.createRoot(container);
});

after(() => {
  root?.unmount();
  restore();
});

beforeEach(() => {
  delivers = true;
  calls.length = 0;
  act(() => client.agent_messages_store.set({ waiting: {}, drafts: {} }));
});

test("the field names the agent, and a sent message shows at once as sent, then as seen where the agent read it", async () => {
  show();
  assert.equal(by_class("agent-composer-mention")[0]?.textContent, "@Mira");
  const steer_id = await send("  look at the lexer ");
  assert.deepEqual(calls.at(-1), { name: "agents:message", args: ["g1", "r1", "look at the lexer", steer_id] });
  assert.equal(props(area()).value, "");
  assert.deepEqual(bubbles(), [["look at the lexer", "sent"]]);
  show([steer(steer_id, "look at the lexer")]);
  assert.deepEqual(bubbles(), [["look at the lexer", "seen"]]);
  listeners.get("agent:event")?.({ type: "steer", run_id: "r1", steer_id });
  assert.deepEqual(client.agent_messages_store.get().waiting, {});
});

test("only the newest message of each state carries its status, and an instruction of the main agent is no bubble", async () => {
  show();
  await send("third");
  await send("fourth");
  show([steer("a", "first"), steer("b", "second"), { id: "steer:m", round: 1, kind: "steer", text: "from main" }]);
  assert.deepEqual(bubbles(), [["first", null], ["second", "seen"], ["third", null], ["fourth", "sent"]]);
});

test("a refused message and one the run never read are marked as not delivered, and an ended agent has no field", async () => {
  show();
  delivers = false;
  await send("refused");
  assert.deepEqual(bubbles(), [["refused", "failed"]]);
  delivers = true;
  act(() => client.agent_messages_store.set({ waiting: {}, drafts: {} }));
  await send("too late");
  show([], "cancelled");
  assert.deepEqual(bubbles(), [["too late", "failed"]]);
  assert.equal(area(), undefined);
});
