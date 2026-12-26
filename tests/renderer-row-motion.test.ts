import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { bundle, FakeElement, install_dom, quiet_vx } from "./dom-kit.ts";

class FakeEffect {
  id: string;
  pseudoElement: string | null;

  constructor(id: string, pseudo: string | null) {
    this.id = id;
    this.pseudoElement = pseudo;
  }

  get target(): FakeElement | null {
    return row_of(this.id) ?? null;
  }
}

class FakeCssAnimation {
  finished = false;
  effect: FakeEffect;
  animationName: string;

  constructor(id: string, animation_name: string, pseudo: string | null = null) {
    this.effect = new FakeEffect(id, pseudo);
    this.animationName = animation_name;
  }

  finish() {
    this.finished = true;
  }
}

type Animated = FakeElement & { getAnimations: (options?: { subtree?: boolean }) => FakeCssAnimation[]; querySelectorAll: (selector: string) => FakeElement[]; querySelector: (selector: string) => FakeElement | null };

let client: any;
let container: FakeElement;
let root: any;
let restore = () => {};
let lookups = 0;
let animations: FakeCssAnimation[] = [];

const globals = globalThis as unknown as Record<string, unknown>;

const has_class = (name: string) => (element: FakeElement) => element.className.split(" ").includes(name);

before(async () => {
  const dom = install_dom(quiet_vx);
  const prototype = FakeElement.prototype as Animated;
  prototype.getAnimations = function (options) {
    lookups += 1;
    return animations.filter(({ effect }) => (effect.target === this && effect.pseudoElement === null) || (options?.subtree === true && effect.target !== null && this.contains(effect.target)));
  };
  prototype.querySelectorAll = function () {
    return this.matching(has_class("chat-row"));
  };
  prototype.querySelector = function () {
    return this.matching(has_class("chat-row-time"))[0] ?? null;
  };
  Object.assign(globals, { CSSAnimation: FakeCssAnimation, CSSTransition: class {}, KeyframeEffect: FakeEffect });
  restore = () => {
    for (const name of ["getAnimations", "querySelectorAll", "querySelector"]) Reflect.deleteProperty(prototype, name);
    for (const name of ["CSSAnimation", "CSSTransition", "KeyframeEffect"]) Reflect.deleteProperty(globals, name);
    dom.restore();
  };
  client = await bundle(
    [
      'export { createElement, useRef } from "react";',
      'export { flushSync } from "react-dom";',
      'export { createRoot } from "react-dom/client";',
      'export { use_row_motion } from "./src/features/sidebar/use-row-motion.ts";',
    ],
    [],
  );
  container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
});

beforeEach(() => {
  client.flushSync(() => root?.unmount());
  root = client.createRoot(container);
  animations = [];
  lookups = 0;
});

after(() => {
  client.flushSync(() => root.unmount());
  restore();
});

const List = ({ ids }: { ids: string[] }) => {
  const list = client.useRef(null);
  client.use_row_motion(list);
  return client.createElement(
    "div",
    { ref: list },
    ids.map((id) => client.createElement("div", { key: id, className: "chat-row", "data-chat-id": id }, client.createElement("span", { className: "chat-row-time" }, "now"))),
  );
};

const show = (ids: string[]) => client.flushSync(() => root.render(client.createElement(List, { ids })));

const row_of = (id: string) => container.matching((element) => element.getAttribute("data-chat-id") === id)[0] as FakeElement;

const ids = Array.from({ length: 136 }, (_, index) => `chat-${index}`);

test("a change in a long chat list looks up the running animations once, not once per chat", () => {
  show(ids);
  lookups = 0;
  show([ids[135], ...ids.slice(0, 135)]);
  assert.equal(lookups, 1);
});

test("a chat that joins plays its entry animation to the end, a row that only moved does not play it again", () => {
  show(["a", "b"]);
  const joining = new FakeCssAnimation("new", "fade-up");
  const moved = new FakeCssAnimation("a", "fade-up");
  const other = new FakeCssAnimation("a", "brand-drift");
  const pseudo = new FakeCssAnimation("b", "fade-up", "::after");
  animations = [joining, moved, other, pseudo];
  show(["new", "a", "b"]);
  assert.deepEqual([joining, moved, other, pseudo].map((animation) => animation.finished), [false, true, false, false]);
  show(["new", "a", "b", "last"]);
  assert.equal(joining.finished, false);
});
