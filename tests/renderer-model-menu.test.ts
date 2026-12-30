import assert from "node:assert/strict";
import path from "node:path";
import { after, before, test } from "node:test";
import type { Plugin } from "esbuild";
import type { ModelEntry } from "../shared/models.ts";
import { bundle, FakeElement, install_dom, quiet_vx, stub_components } from "./dom-kit.ts";

let client: any;
let container: FakeElement;
let root: any;
let restore = () => {};

const floating_stub: Plugin = {
  name: "stub-floating",
  setup(builder) {
    builder.onResolve({ filter: /Floating.tsx$/ }, (args) => (path.basename(args.importer) === "ModelMenu.tsx" ? { path: "Floating", namespace: "floating-stub" } : undefined));
    builder.onLoad({ filter: /.*/, namespace: "floating-stub" }, () => ({
      contents: 'import { createElement } from "react"; export const Floating = (props) => createElement("div", { className: props.className }, props.children);',
      loader: "js",
      resolveDir: process.cwd(),
    }));
  },
};

const entry = (id: string, provider: string, efforts = ["low", "high"]): ModelEntry => ({
  id,
  label: id,
  provider,
  provider_order: ["route"],
  efforts,
  default_effort: efforts[0],
  vision: false,
  context_length: 128_000,
  max_output: 16_000,
  reasoning_passback: false,
});

const models = [{ ...entry("one/a", "One"), tiers: { fast: { provider_order: ["one/fast"] }, ultrafast: { provider_order: ["one/ultrafast"] } } }, entry("one/b", "One"), entry("two/c", "Two"), entry("two/single", "Two", ["high"])];

const seen: Record<string, unknown[]> = { view: [], choice: [], close: [] };

const show = (view: unknown, model = "two/c", tier?: string) => {
  for (const list of Object.values(seen)) list.length = 0;
  client.flushSync(() =>
    root.render(
      client.createElement(client.ModelMenu, {
        open: false,
        anchor: null,
        catalog: { models, default_model: "one/a" },
        choice: { model, effort: "high", pro: false, ...(tier ? { tier } : {}) },
        view,
        on_view: (next: unknown) => seen.view.push(next),
        on_choice: (next: { model: string; tier?: string }) => seen.choice.push(next.tier ? `${next.model} ${next.tier}` : next.model),
        on_close: () => seen.close.push(true),
      }),
    ),
  );
};

const rows = () => container.matching((element) => element.className === "menu-item");

const press = (element: FakeElement | undefined) => {
  assert.ok(element);
  const key = Object.keys(element).find((name) => name.startsWith("__reactProps$"));
  assert.ok(key);
  client.flushSync(() => (element as unknown as Record<string, { onClick: () => void }>)[key].onClick());
};

const back = () => container.matching((element) => element.className.includes("model-menu-back"))[0];

before(async () => {
  const dom = install_dom(quiet_vx);
  restore = dom.restore;
  client = await bundle(
    ['export { createElement } from "react";', 'export { flushSync } from "react-dom";', 'export { createRoot } from "react-dom/client";', 'export { ModelMenu } from "./src/features/composer/ModelMenu.tsx";'],
    [floating_stub, stub_components("", {})],
  );
  container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  root = client.createRoot(container);
});

after(() => {
  client.flushSync(() => root.unmount());
  restore();
});

test("the menu lists the providers with the current one first, and a provider opens its own models", () => {
  show("models");
  assert.deepEqual(rows().map((row) => row.textContent), ["Two", "One"]);
  press(rows()[1]);
  assert.deepEqual(seen.view, [{ provider: "One" }]);
  show({ provider: "One" });
  assert.deepEqual(rows().map((row) => row.textContent), ["one/a", "one/b"]);
});

test("picking a model opens its efforts, a model with one effort closes the menu", () => {
  show({ provider: "One" });
  press(rows()[1]);
  assert.deepEqual([seen.choice, seen.view, seen.close], [["one/b"], ["effort"], []]);
  show({ provider: "Two" });
  press(rows()[1]);
  assert.deepEqual([seen.choice, seen.view, seen.close], [["two/single"], [], [true]]);
});

test("back goes from the models to the providers and from there to the effort view", () => {
  show({ provider: "Two" });
  press(back());
  assert.deepEqual(seen.view, ["models"]);
  show("models");
  press(back());
  assert.deepEqual(seen.view, ["effort"]);
  show("models", "two/single");
  assert.equal(container.matching((element) => element.tagName === "BUTTON" && element.className.includes("model-menu-back")).length, 0);
});

test("the lightning shows only for a model with Fast, switches it on and off, and replaces another speed", () => {
  const lightning = () => container.matching((element) => element.className.split(" ").includes("model-menu-fast"));
  const name = () => container.matching((element) => element.className === "model-menu-current-model")[0]?.textContent;
  show("effort", "one/b");
  assert.equal(lightning().length, 0);
  show("effort", "one/a");
  assert.equal(lightning()[0]?.getAttribute("aria-checked"), "false");
  press(lightning()[0]);
  assert.deepEqual(seen.choice, ["one/a fast"]);
  show("effort", "one/a", "fast");
  assert.equal(lightning()[0]?.getAttribute("aria-checked"), "true");
  assert.equal(name(), "one/a");
  press(lightning()[0]);
  assert.deepEqual(seen.choice, ["one/a"]);
  show("effort", "one/a", "ultrafast");
  assert.equal(lightning()[0]?.getAttribute("aria-checked"), "false");
  assert.equal(name(), "one/a Ultrafast");
  press(lightning()[0]);
  assert.deepEqual(seen.choice, ["one/a fast"]);
});
