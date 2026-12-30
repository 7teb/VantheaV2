import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { bundle, install_dom, stub_components, type FakeElement } from "./dom-kit.ts";

type Waiting = { name: string; resolve: (value: unknown) => void; reject: (error: unknown) => void };

const listeners = new Map<string, (payload: unknown) => void>();
const waiting: Waiting[] = [];
const print = console.error;
let client: any;
let root: any;
let dom: ReturnType<typeof install_dom>;
let closed = 0;

const task = (id: string, enabled = true) => ({
  id,
  chat_id: `chat-${id}`,
  name: `name ${id}`,
  prompt: `prompt ${id}`,
  interval: "1h",
  enabled,
  choice: { model: "m", effort: "", pro: false },
  mode: "auto",
  project_path: "",
  created_at: "2026-12-30T10:00:00.000Z",
  updated_at: "2026-12-30T10:00:00.000Z",
  next_run_at: "2026-12-30T11:00:00.000Z",
  last_run: null,
  runs: [],
  running: false,
});

const settle = async () => {
  for (let index = 0; index < 4; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  client.flushSync(() => {});
};

const props = (element: FakeElement): any => (element as any)[Object.keys(element).find((key) => key.startsWith("__reactProps$"))!];
const elements = (name: string) => dom.document.body.matching((element) => element.nodeName === name);
const alerts = () => dom.document.body.matching((element) => element.getAttribute("role") === "alert").map((element) => element.textContent);
const show = (open: boolean, shown: unknown) =>
  client.flushSync(() => root.render(client.createElement(client.ScheduledDialog, { open, task: shown, on_close: () => (closed += 1) })));
const submit = () => client.flushSync(() => void props(elements("FORM")[0]!).onSubmit({ preventDefault() {} }));
const enabled = () => client.scheduled_store.get().items.map((item: { enabled: boolean }) => item.enabled);

before(async () => {
  const invoke = (name: string) => new Promise((resolve, reject) => waiting.push({ name, resolve, reject }));
  const on = (name: string, listener: (payload: unknown) => void) => {
    listeners.set(name, listener);
    return () => listeners.delete(name);
  };
  dom = install_dom({ invoke, on, send: () => {} } as any);
  client = await bundle(
    [
      'export { createElement } from "react"; export { flushSync } from "react-dom"; export { createRoot } from "react-dom/client";',
      'export { ScheduledDialog } from "./src/features/scheduled/ScheduledDialog.tsx";',
      'export { init_scheduled, load_scheduled, scheduled_store, set_scheduled_enabled } from "./src/state/scheduled.ts";',
      'export { settings_store } from "./src/state/settings.ts";',
    ],
    [
      stub_components("ScheduledDialog.tsx", {
        Dialog: "export const Dialog = ({ open, children }) => (open ? children : null);",
        Segmented: "export const Segmented = () => null;",
        Select: "export const Select = () => null;",
        ModelField: "export const ModelField = () => null;",
      }),
    ],
  );
  client.settings_store.set({ projects: [], model: "m", effort: "", mode: "auto" });
  const container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  root = client.createRoot(container);
});

beforeEach(() => {
  console.error = () => undefined;
  client.flushSync(() => root.render(null));
  listeners.clear();
  waiting.length = 0;
  closed = 0;
  client.scheduled_store.set({ status: "loading", items: [] });
});

after(() => {
  console.error = print;
  root?.unmount();
  dom.restore();
});

test("a list answer that arrives after a newer change event does not bring the old state back", async () => {
  const stop = client.init_scheduled();
  listeners.get("scheduled:changed")?.([task("a", false)]);
  waiting[0]?.resolve([task("a", true)]);
  await settle();
  assert.deepEqual(enabled(), [false]);
  void client.load_scheduled();
  listeners.get("scheduled:changed")?.([task("a", false)]);
  waiting[1]?.reject(new Error("the connection dropped"));
  await settle();
  assert.equal(client.scheduled_store.get().status, "ready");
  stop();
});

test("the answers of two lists and a change count in the order they were asked for", async () => {
  void client.load_scheduled();
  void client.set_scheduled_enabled("a", false);
  waiting[1]?.resolve([task("a", false)]);
  await settle();
  waiting[0]?.resolve([task("a", true)]);
  await settle();
  assert.deepEqual(enabled(), [false]);
});

test("a save that ends after its dialog was closed leaves the next draft open and without its error", async () => {
  for (const outcome of ["saved", "failed"] as const) {
    waiting.length = 0;
    show(true, task("a"));
    submit();
    show(false, task("a"));
    show(true, task("b"));
    assert.equal(waiting.length, 1);
    if (outcome === "saved") {
      waiting[0]?.resolve([task("a")]);
    } else {
      waiting[0]?.reject(new Error("disk full"));
    }
    await settle();
    assert.equal(closed, 0, outcome);
    assert.deepEqual(alerts(), [], outcome);
    show(false, null);
  }
});

test("a new draft can be saved while the save of a closed one is still running", async () => {
  show(true, task("a"));
  submit();
  show(false, task("a"));
  show(true, task("b"));
  submit();
  assert.equal(waiting.length, 2);
  waiting[0]?.resolve([task("a")]);
  await settle();
  submit();
  assert.equal(waiting.length, 2);
  waiting[1]?.resolve([task("b")]);
  await settle();
  assert.equal(closed, 1);
});
