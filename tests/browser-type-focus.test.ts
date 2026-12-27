import assert from "node:assert/strict";
import { test } from "node:test";
import vm from "node:vm";
import { read_ax_node } from "../electron/browser/ax.ts";
import { type_ref } from "../electron/browser/input.ts";
import { store_snapshot } from "../electron/browser/refs.ts";
import { invalidate_tab } from "../electron/browser/state.ts";
import type { BrowserTab } from "../electron/browser/state.ts";
import { FakeView } from "./browser-electron-stub.ts";

const typed = "example";

const type_in_field = (scenario: string) => {
  const guest = new FakeView({}).webContents;
  const tab = { guest, tab_id: "tab", epoch: 1, snapshots: new Map(), snapshot_seq: 0, visuals: new Map(), waiters: new Set() } as unknown as BrowserTab;
  const node = { backendDOMNodeId: 7, role: { value: "textbox" }, name: { value: "Title" } };
  const entry = { ...read_ax_node(node), epoch: tab.epoch, session_id: "" };
  const refs = new Map([["b1", entry]]);
  const snapshot = store_snapshot(tab, { epoch: tab.epoch, created_at: Date.now(), consumed: false, refs, frames: new Map() });
  const events: string[] = [];
  const element = (over: Record<string, unknown> = {}) => {
    const made: Record<string, unknown> = { nodeType: 1, tagName: "DIV", isConnected: true, getRootNode: () => root, contains: (other: unknown) => other === made, focus: () => undefined, ...over };
    return made;
  };
  const body = element({ tagName: "BODY" });
  const root: { activeElement: unknown } = { activeElement: body };
  const inner: { activeElement: unknown } = { activeElement: null };
  const document = scenario === "shadow" ? { activeElement: element() } : root;
  const editor = element({ isContentEditable: true, contains: () => true });
  const overlay = element({ tagName: "INPUT" });
  const nested = element({ tagName: "INPUT", getRootNode: () => inner });
  const paragraph = element({ isContentEditable: true });
  const focus = () => {
    root.activeElement = scenario === "redirect" ? overlay : field;
    if (scenario === "navigate") field.isConnected = false;
    if (scenario === "frame") invalidate_tab(tab, true);
  };
  const fields: Record<string, Record<string, unknown>> = {
    paragraph,
    "text in an editor": element({ nodeType: 3, tagName: undefined, parentElement: paragraph }),
    "text of a label": element({ nodeType: 3, tagName: undefined, parentElement: element({ tagName: "LABEL" }) }),
    "opened input": element({ focus: () => (root.activeElement = field) }),
    "input opened in a shadow root": element(),
    button: element(),
  };
  const field: Record<string, unknown> = fields[scenario] ?? element({ tagName: "INPUT", focus });
  const click = () => {
    if (scenario === "paragraph" || scenario === "text in an editor") root.activeElement = editor;
    if (scenario === "text of a label" || scenario === "opened input") root.activeElement = overlay;
    if (scenario === "button") root.activeElement = element({ tagName: "BUTTON" });
    if (scenario === "input opened in a shadow root") {
      inner.activeElement = nested;
      root.activeElement = element({ shadowRoot: inner });
    }
  };
  const objects = new Map<string, unknown>([["field", field]]);
  tab.guest.debugger.sendCommand = async (method, params = {}) => {
    if (method === "Accessibility.getPartialAXTree") return { nodes: [node] };
    if (method === "DOM.resolveNode") return { object: { objectId: "field" } };
    if (method === "DOM.getContentQuads") return { quads: [[1, 1, 21, 1, 21, 21, 1, 21]] };
    if (method === "Runtime.callFunctionOn") {
      if (scenario === "submit by itself" && events.includes(typed)) throw new Error("Cannot find context with specified id");
      const code = params.functionDeclaration;
      if (code.includes("scrollIntoView")) return {};
      if (code.includes("getBoundingClientRect")) return { result: { value: { connected: true, rect: { x: 1, y: 1, width: 20, height: 20 } } } };
      if (code.includes("elementFromPoint")) return { result: { value: { ok: true } } };
      const args = params.arguments.map((arg: { value: unknown }) => arg.value);
      const value = vm.runInNewContext(`(${code}).apply(field, args)`, { document, field: objects.get(params.objectId), args });
      if (params.returnByValue) return { result: { value } };
      objects.set("focused", value);
      return { result: value ? { objectId: "focused" } : {} };
    }
    if (method === "Input.dispatchMouseEvent") {
      if (params.type === "mouseReleased") click();
      return {};
    }
    if (method === "Input.dispatchKeyEvent") {
      events.push(`${params.type} ${params.key}`);
      if (scenario === "blur" && params.key === "a") root.activeElement = body;
      if (scenario === "reload" && params.key === "Backspace") field.isConnected = false;
      if (scenario === "text in an editor" && params.key === "Backspace") Object.assign(field, { parentElement: null, isConnected: false });
      return {};
    }
    if (method === "Input.insertText") {
      events.push(params.text);
      if (scenario === "advance") root.activeElement = body;
      return {};
    }
    throw new Error(method);
  };
  const request = { snapshot_id: snapshot.snapshot_id, ref: "b1", text: typed, clear: true, submit: true };
  return { events, focused: () => (root.activeElement === overlay ? "opened input" : "other"), result: type_ref(tab, request, new AbortController().signal) };
};

const sequence = ["rawKeyDown a", "keyUp a", "rawKeyDown Backspace", "keyUp Backspace", "example", "rawKeyDown Enter", "keyUp Enter"];

for (const [scenario, count, message] of [
  ["redirect", 0, /nothing was typed/],
  ["navigate", 0, /nothing was typed/],
  ["button", 0, /nothing was typed/],
  ["blur", 2, /nothing was typed/],
  ["reload", 4, /was cleared.*text was not typed/],
  ["advance", 5, /text was typed.*Enter was not pressed/],
  ["submit by itself", 5, /text was typed.*page changed.*Enter was not pressed/],
] as const) {
  test(`typing stops at the last confirmed focus after ${scenario}`, async () => {
    const { result, events } = type_in_field(scenario);
    await assert.rejects(result, message);
    assert.deepEqual(events, sequence.slice(0, count));
  });
}

for (const scenario of ["document", "shadow", "paragraph", "text in an editor", "text of a label", "opened input", "input opened in a shadow root", "frame"]) {
  test(`typing clears, inserts and submits when the focus is right, case ${scenario}`, async () => {
    const { result, events, focused } = type_in_field(scenario);
    assert.equal((await result).label, "Title");
    assert.deepEqual(events, sequence);
    assert.equal(focused() === "opened input", scenario === "opened input" || scenario === "text of a label");
  });
}
