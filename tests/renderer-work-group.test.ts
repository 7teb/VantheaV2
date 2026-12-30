import assert from "node:assert/strict";
import { after, before, mock, test } from "node:test";
import type { ReasoningStep, ToolStep } from "../shared/chat.ts";
import { bundle, FakeElement, install_dom, quiet_vx, stub_components } from "./dom-kit.ts";

let client: any;
let container: FakeElement;
let root: any;
let restore = () => {};

const stubs: Record<string, string> = {
  ToolRow: 'import { createElement } from "react"; export const ToolRow = (props) => createElement("div", { className: "tool-row", "data-id": props.step.id });',
  ApprovalCard: 'import { createElement } from "react"; export const ApprovalCard = (props) => createElement("div", { className: "approval-stub", "data-request": props.request.request_id });',
  DotSpinner: 'import { createElement } from "react"; export const DotSpinner = () => createElement("span", { className: "dot-spinner" });',
  Markdown: 'import { createElement } from "react"; export const Markdown = (props) => createElement("div", { className: "markdown-stub" }, props.text);',
};

const render = (steps: (ToolStep | ReasoningStep)[], streaming: boolean, pending = false, tokens?: number) =>
  client.flushSync(() => root.render(client.createElement(client.WorkGroup, { chat_id: "c1", steps, streaming, tail: true, pending, tokens })));

const clear = () => client.flushSync(() => root.render(null));

const with_class = (name: string, scope: FakeElement = container) => scope.matching((element) => element.className.split(" ").includes(name));

const head = () => with_class("work-group-head")[0] as FakeElement;

const head_label = () => with_class("tool-row-label", head())[0]?.textContent ?? null;

const head_meta = () => with_class("tool-row-duration", head())[0]?.textContent ?? null;

const group = () => with_class("work-group")[0] as FakeElement;

const press = (element: FakeElement) => {
  const props_key = Object.keys(element).find((key) => key.startsWith("__reactProps$"));
  assert.ok(props_key);
  const props = (element as unknown as Record<string, { onClick: (event: unknown) => void }>)[props_key];
  client.flushSync(() => props.onClick({ currentTarget: element }));
};

const tool = (id: string, name: string, started: number | null, ended: number | null, args: Record<string, unknown> = {}): ToolStep => ({
  id,
  round: 1,
  kind: "tool",
  index: 0,
  call_id: `call_${id}`,
  name,
  args,
  status: ended === null ? "running" : "done",
  progress: null,
  approval: null,
  view: null,
  error: null,
  result_text: "ok",
  started_at: started,
  ended_at: ended,
});

const thought = (id: string, started: number, ended: number | null, text: string, status_line?: string): ReasoningStep => ({
  id,
  round: 1,
  kind: "reasoning",
  text,
  started_at: started,
  ended_at: ended,
  ...(status_line ? { status_line } : {}),
});

const now = Date.parse("2026-10-25T12:00:00.000Z");

const finished = (): (ToolStep | ReasoningStep)[] => [
  tool("a1", "read_file", now - 64_000, now - 63_000, { path: "packer.py" }),
  thought("r1", now - 63_000, now - 57_000, "**Checking how start_watcher.py builds the package**\n\nIt calls the packer."),
  tool("a2", "read_file", now - 57_000, now - 56_000, { path: "start_watcher.py" }),
  thought("r2", now - 56_000, now - 54_000, "plain notes without a heading"),
  thought("r3", now - 54_000, now - 53_000, ""),
  tool("g1", "grep_files", now - 53_000, now - 6_000, { query: "trailer" }),
];

before(async () => {
  const dom = install_dom(quiet_vx);
  restore = dom.restore;
  Object.assign(Reflect.get(globalThis, "window") as object, { setInterval, clearInterval });
  client = await bundle(
    [
      'export { createElement } from "react";',
      'export { flushSync } from "react-dom";',
      'export { createRoot } from "react-dom/client";',
      'export { WorkGroup } from "./src/features/tools/WorkGroup.tsx";',
    ],
    [stub_components("WorkGroup.tsx", stubs), stub_components("ThoughtRow.tsx", stubs)],
  );
  container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  root = client.createRoot(container);
});

after(() => {
  root?.unmount();
  restore();
});

test("a finished group starts closed with the tool count and shows no time", () => {
  render(finished(), false);
  assert.equal(group().getAttribute("data-open"), "false");
  assert.equal(head().getAttribute("aria-expanded"), "false");
  assert.equal(head_label(), "Read files");
  assert.equal(head_meta(), null);
  assert.equal(with_class("dot-spinner").length, 0);
  clear();
});

test("a finished group shows the icon of its first tool call instead of a fixed terminal square", () => {
  const path_d = (d: string) => (element: FakeElement) => element.getAttribute("d") === d;
  const terminal = path_d("M1.5 3L3 1.5H21L22.5 3V21L21 22.5H3L1.5 21V3ZM3 3V21H21V3H3Z");
  const book = path_d("M12 6.5C10.5 5 8.5 4 5.5 4h-2a1 1 0 0 0-1 1v12.5a1 1 0 0 0 1 1h2.5c2.5 0 4.5.7 6 2 1.5-1.3 3.5-2 6-2h2.5a1 1 0 0 0 1-1V5a1 1 0 0 0-1-1h-2c-3 0-5 1-6.5 2.5z");
  render(finished(), false);
  assert.equal(head().matching(book).length, 1);
  assert.equal(head().matching(terminal).length, 0);
  clear();
  render([tool("c1", "run_command", now - 70_000, now - 69_000, { command: "npm test" }), ...finished()], false);
  assert.equal(head().matching(terminal).length, 1);
  assert.equal(head().matching(book).length, 0);
  clear();
});

test("an open group lists tools and described thoughts in order, blank thoughts stay out", () => {
  render(finished(), false);
  press(head());
  assert.equal(group().getAttribute("data-open"), "true");
  const body = with_class("work-group-body")[0] as FakeElement;
  assert.ok(with_class("work-group-scroll").some((scroll) => scroll.contains(body)));
  assert.deepEqual(
    body.children.map((row) => (row.className === "tool-row" ? `tool:${row.getAttribute("data-id")}` : `thought:${with_class("tool-row-label", row)[0]?.textContent}|${with_class("tool-row-duration", row)[0]?.textContent ?? ""}`)),
    ["tool:a1", "thought:Checking how start_watcher.py builds the package|", "tool:a2", "thought:Thought|", "tool:g1"],
  );
  assert.equal(with_class("thought-mark").length, 2);
  press(head());
  assert.equal(group().getAttribute("data-open"), "false");
  clear();
});

test("a closed group puts none of its rows on the page until it is opened, and keeps them after closing", () => {
  render(finished(), false);
  assert.equal(with_class("work-group-scroll").length, 0);
  assert.equal(with_class("tool-row").length, 0);
  press(head());
  assert.equal(with_class("tool-row").length, 3);
  press(head());
  assert.equal(group().getAttribute("data-open"), "false");
  assert.equal(with_class("tool-row").length, 3);
  clear();
});

test("a streaming group stays closed, names its streaming thought without a time, approvals stay outside the closed body", () => {
  mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now });
  Object.assign(Reflect.get(globalThis, "window") as object, { setTimeout, clearTimeout, setInterval, clearInterval });
  try {
    const live = [...finished(), thought("r4", now - 2_000, null, "Planning the fix", "Planning where the length gets written")];
    render(live, true);
    assert.equal(group().getAttribute("data-open"), "false");
    assert.equal(group().getAttribute("data-running"), "true");
    assert.equal(head_label(), "Planning where the length gets written");
    assert.equal(head_meta(), null);
    assert.equal(with_class("tool-row-elapsed", head()).length, 0);
    assert.equal(with_class("dot-spinner").length, 1);
    const asking: ToolStep = {
      ...tool("c1", "run_command", now, null, { command: "npm test" }),
      status: "awaiting_approval",
      approval: { kind: "command", command: "npm test", cwd: ".", background: false, review: null, grant_prefix: null, request_id: "approval-1" },
    };
    client.flushSync(() => mock.timers.tick(700));
    render([...finished(), { ...live[6], ended_at: now } as ReasoningStep, asking], true);
    assert.equal(with_class("approval-stub").length, 1);
    assert.equal(with_class("approval-stub")[0]?.getAttribute("data-request"), "approval-1");
    assert.equal(with_class("collapsible-body").some((body) => body.contains(with_class("approval-stub")[0] as FakeElement)), false);
    assert.equal(group().getAttribute("data-open"), "false");
  } finally {
    clear();
    mock.timers.reset();
    Object.assign(Reflect.get(globalThis, "window") as object, { setTimeout, clearTimeout, setInterval, clearInterval });
  }
});

test("a running group shows the dots in its head also while a command waits for the review, the rows keep their own icons", () => {
  const reviewing: ToolStep = { ...tool("c2", "run_command", now - 4_000, null, { command: "npm test" }), progress: { label: "", lines: null, output_tail: null, phase: "review" } };
  render([...finished(), reviewing], true);
  assert.equal(group().getAttribute("data-review"), "true");
  assert.equal(with_class("dot-spinner").length, 1);
  assert.equal(with_class("dot-spinner", head()).length, 1);
  press(head());
  assert.equal(with_class("dot-spinner", with_class("work-group-body")[0] as FakeElement).length, 0);
  clear();
});

test("a group that waits for the next round keeps the dots and says Thinking instead of showing its summary", () => {
  render(finished(), true, true);
  assert.equal(group().getAttribute("data-running"), "true");
  assert.equal(with_class("dot-spinner", head()).length, 1);
  assert.equal(head_label(), "Thinking");
  clear();
});

test("an open group that waits without a thinking count shows no Thinking row", () => {
  const thoughts = () => with_class("thought-row").length;
  render(finished(), true, true);
  press(head());
  const settled = thoughts();
  assert.equal(with_class("work-group-body")[0].textContent.includes("Thinking"), false);
  render(finished(), true, true, 1_000);
  assert.equal(thoughts(), settled + 1);
  render(finished(), true, true);
  assert.equal(thoughts(), settled);
  press(head());
});

test("an open group that waits for the model ends with a Thinking row and its live count, which turns into the thought", () => {
  const thoughts = () => with_class("thought-row");
  const label = (row: FakeElement | undefined) => (row ? with_class("tool-row-label", row)[0]?.textContent : null);
  render(finished(), true, true, 12_400);
  assert.equal(head_label(), "Thinking· 12k tokens");
  press(head());
  assert.notEqual(head_label(), "Thinking· 12k tokens");
  assert.equal(with_class("thinking-tokens", head()).length, 0);
  const body = with_class("work-group-body")[0] as FakeElement;
  const row = thoughts().at(-1);
  assert.equal(body.children.at(-1), row);
  assert.equal(label(row), "Thinking· 12k tokens");
  assert.equal(row?.getAttribute("data-pending"), "true");
  render(finished(), true, true, 13_600);
  assert.equal(label(thoughts().at(-1)), "Thinking· 14k tokens");
  render([...finished(), thought("r9", now, null, "")], true, false, 13_600);
  assert.equal(label(thoughts().at(-1)), "Thinking· 14k tokens");
  render([...finished(), thought("r9", now, null, "Planning the hill", "Planning the hill")], true);
  assert.equal(thoughts().at(-1), row);
  assert.equal(label(row), "Planning the hill");
  assert.equal(row?.getAttribute("data-pending"), null);
  render([...finished(), thought("r9", now, now, "Planning the hill", "Planning the hill")], false);
  assert.equal(thoughts().length, 3);
  clear();
});

test("every head label stays at least 650 ms before the next one replaces it", () => {
  mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now });
  Object.assign(Reflect.get(globalThis, "window") as object, { setTimeout, clearTimeout, setInterval, clearInterval });
  try {
    const base = finished();
    render([...base, thought("r4", now, null, "")], true);
    assert.equal(head_label(), "Thinking");
    render([...base, thought("r4", now, now + 100, "x"), tool("a3", "read_file", now + 100, null, { path: "build.py" })], true);
    assert.equal(head_label(), "Thinking");
    client.flushSync(() => mock.timers.tick(400));
    assert.equal(head_label(), "Thinking");
    client.flushSync(() => mock.timers.tick(250));
    assert.equal(head_label(), "Reading build.py");
    client.flushSync(() => mock.timers.tick(1_000));
    render([...base, thought("r4", now, now + 100, "x"), tool("a3", "read_file", now + 100, now + 1_700, { path: "build.py" })], true);
    assert.equal(head_label(), "Read files");
    assert.equal(with_class("dot-spinner").filter((spinner) => !spinner.leaving).length, 0);
  } finally {
    clear();
    mock.timers.reset();
    Object.assign(Reflect.get(globalThis, "window") as object, { setTimeout, clearTimeout, setInterval, clearInterval });
  }
});

const scroll_probe = () => {
  const resizes: (() => void)[] = [];
  const listeners = new Map<string, () => void>();
  const observer = Object.getOwnPropertyDescriptor(globalThis, "ResizeObserver");
  const listen = Reflect.get(FakeElement.prototype, "addEventListener");
  Object.defineProperty(globalThis, "ResizeObserver", {
    configurable: true,
    value: class {
      constructor(callback: () => void) {
        resizes.push(callback);
      }
      observe() {}
      disconnect() {}
    },
  });
  Reflect.set(FakeElement.prototype, "addEventListener", function (this: FakeElement, name: string, listener: () => void) {
    listeners.set(`${name}:${this.className}`, listener);
  });
  return {
    grow: (node: FakeElement, height: number) => {
      Object.assign(node, { scrollHeight: height });
      resizes.at(-1)?.();
    },
    scroll_to: (node: FakeElement, top: number) => {
      Object.assign(node, { scrollTop: top });
      listeners.get(`scroll:${node.className}`)?.();
    },
    click_body: () => listeners.get("click:work-group-body")?.(),
    restore: () => {
      Reflect.set(FakeElement.prototype, "addEventListener", listen);
      if (observer) {
        Object.defineProperty(globalThis, "ResizeObserver", observer);
      }
    },
  };
};

test("the group body stays at its bottom while rows grow, unless the user scrolled up", () => {
  const { grow, scroll_to, restore: unprobe } = scroll_probe();
  try {
    render([...finished(), thought("r4", now, null, "")], true);
    press(head());
    const live = with_class("work-group-scroll")[0] as FakeElement;
    Object.assign(live, { scrollTop: 0, clientHeight: 288 });
    grow(live, 600);
    assert.equal(Reflect.get(live, "scrollTop"), 600);
    scroll_to(live, 100);
    grow(live, 700);
    assert.equal(Reflect.get(live, "scrollTop"), 100);
    scroll_to(live, 412);
    grow(live, 800);
    assert.equal(Reflect.get(live, "scrollTop"), 800);
    clear();
    render(finished(), false);
    press(head());
    const loaded = with_class("work-group-scroll")[0] as FakeElement;
    Object.assign(loaded, { scrollTop: 0, clientHeight: 288 });
    grow(loaded, 600);
    assert.equal(Reflect.get(loaded, "scrollTop"), 0);
  } finally {
    clear();
    unprobe();
  }
});

test("a row the user opens never moves the group body, and the body stops following once the turn ends", () => {
  const { grow, scroll_to, click_body, restore: unprobe } = scroll_probe();
  try {
    render([...finished(), thought("r4", now, null, "")], true);
    press(head());
    const body = with_class("work-group-scroll")[0] as FakeElement;
    Object.assign(body, { scrollTop: 0, clientHeight: 288 });
    grow(body, 600);
    assert.equal(Reflect.get(body, "scrollTop"), 600);
    click_body();
    grow(body, 1_000);
    assert.equal(Reflect.get(body, "scrollTop"), 600);
    scroll_to(body, 712);
    grow(body, 1_100);
    assert.equal(Reflect.get(body, "scrollTop"), 1_100);
    clear();
    render([...finished(), thought("r4", now, null, "")], true);
    press(head());
    const short = with_class("work-group-scroll")[0] as FakeElement;
    Object.assign(short, { scrollTop: 0, clientHeight: 200, scrollHeight: 200 });
    render(finished(), false);
    grow(short, 900);
    assert.equal(Reflect.get(short, "scrollTop"), 0);
  } finally {
    clear();
    unprobe();
  }
});
