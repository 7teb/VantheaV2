import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { bundle, install_dom, quiet_vx, type FakeElement } from "./dom-kit.ts";

let client: any;
let container: FakeElement;
let root: any;
let restore = () => {};
let style_reads = 0;
const resize_callbacks: (() => void)[] = [];

before(async () => {
  const dom = install_dom(quiet_vx);
  restore = dom.restore;
  const create = dom.document.createElement.bind(dom.document);
  Object.assign(dom.document, {
    createElement: (tag: string) =>
      tag === "canvas" ? { getContext: () => ({ font: "", measureText: (text: string) => ({ width: text.length * 7 }) }) } : create(tag),
  });
  Object.assign(Reflect.get(globalThis, "window") as object, {
    getComputedStyle: () => {
      style_reads += 1;
      return { getPropertyValue: (name: string) => (name === "font-size" ? "13px" : "") };
    },
  });
  class CapturingResizeObserver {
    constructor(callback: () => void) {
      resize_callbacks.push(callback);
    }
    observe() {}
    disconnect() {}
  }
  Object.defineProperty(globalThis, "ResizeObserver", { configurable: true, value: CapturingResizeObserver });
  client = await bundle(
    [
      'export { createElement } from "react";',
      'export { flushSync } from "react-dom";',
      'export { createRoot } from "react-dom/client";',
      'export { use_fitted_phrases } from "./src/features/tools/fitted-phrases.ts";',
    ],
    [],
  );
  container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  root = client.createRoot(container);
});

after(() => {
  root?.unmount();
  restore();
});

test("the work group label refits only when the group gets wider or narrower, not when it only grows taller", () => {
  const group = { clientWidth: 1000 };
  const head = { offsetWidth: 140, parentElement: group };
  const target = { current: { offsetWidth: 100, parentElement: head } };
  const phrases = ["read 3 files", "ran 2 commands", "edited 1 file"];
  const Probe = () => client.createElement("span", null, client.use_fitted_phrases(target, phrases, "more"));
  client.flushSync(() => root.render(client.createElement(Probe)));
  assert.equal(container.textContent, "Read 3 files, ran 2 commands, edited 1 file");
  assert.equal(style_reads, 1);
  const resized = resize_callbacks.at(-1) as () => void;
  client.flushSync(() => resized());
  client.flushSync(() => resized());
  assert.equal(style_reads, 1);
  group.clientWidth = 200;
  client.flushSync(() => resized());
  assert.equal(container.textContent, "Read 3 files, more");
  assert.equal(style_reads, 1);
});
