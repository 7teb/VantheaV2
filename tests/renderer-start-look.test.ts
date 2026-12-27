import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { pick_start_look } from "../src/features/shell/start-look.ts";
import { scene_ids } from "../src/features/shell/scenes/scene-types.ts";
import { bundle, install_dom, quiet_vx, stub_components, type FakeElement } from "./dom-kit.ts";

let client: any;
let container: FakeElement;
let root: any;
let restore = () => {};

before(async () => {
  const dom = install_dom(quiet_vx);
  restore = dom.restore;
  client = await bundle(
    [
      'export { createElement } from "react";',
      'export { flushSync } from "react-dom";',
      'export { createRoot } from "react-dom/client";',
      'export { StartScene } from "./src/features/shell/scenes/StartScene.tsx";',
    ],
    [stub_components("StartScene.tsx", {})],
  );
  container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  root = client.createRoot(container);
});

after(() => {
  root?.unmount();
  restore();
});

test("the start screen always shows a drawn scene, and each one gets the same share of the rolls", () => {
  const counts = new Map<string, number>();
  for (let step = 0; step < 900; step += 1) {
    const look = pick_start_look((step + 0.5) / 900);
    counts.set(look, (counts.get(look) ?? 0) + 1);
  }
  assert.deepEqual([...counts], scene_ids.map((look) => [look, 100]));
});

test("every scene takes its paint from the theme and holds only references it defines", () => {
  for (const scene of scene_ids) {
    client.flushSync(() => root.render(client.createElement(client.StartScene, { key: scene, scene })));
    const ids = new Set<string>();
    const references: string[] = [];
    const paints = new Set<string>();
    for (const element of container.matching(() => true)) {
      const own_id = element.getAttribute("id");
      if (own_id) {
        ids.add(own_id);
      }
      const href = element.getAttribute("href");
      if (href) {
        references.push(href.slice(1));
      }
      for (const name of ["fill", "stroke", "stop-color", "mask", "clip-path"]) {
        const value = element.getAttribute(name);
        const reference = value?.match(/^url\(#(.+)\)$/)?.[1];
        if (reference) {
          references.push(reference);
        } else if (value) {
          paints.add(value);
        }
      }
    }
    assert.ok(references.length > 0, scene);
    assert.deepEqual(references.filter((reference) => !ids.has(reference)), [], scene);
    assert.deepEqual([...paints].filter((paint) => !/^(var\(--scene-\w+\)|none|white)$/.test(paint)), [], scene);
  }
});

test("the night train of the scheduled tasks page is the start scene without the app name", () => {
  const names = (lettered: boolean) => {
    client.flushSync(() => root.render(client.createElement(client.StartScene, { key: String(lettered), scene: "rail", lettered })));
    return container.matching((element) => element.getAttribute("href")?.endsWith("letters") === true).length;
  };
  assert.equal(names(true), 1);
  assert.equal(names(false), 0);
});
