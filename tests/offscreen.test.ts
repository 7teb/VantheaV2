import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { bundle } from "./dom-kit.ts";

type FakeAnimation = { playState: string; pause: () => void; play: () => void; animationName?: string };

const animation = (css = false): FakeAnimation => {
  const entry: FakeAnimation = {
    playState: "running",
    pause: () => void (entry.playState = "paused"),
    play: () => void (entry.playState = "running"),
  };
  if (css) entry.animationName = "skeleton-sweep";
  return entry;
};

const element = (animations: FakeAnimation[]) => {
  const attributes = new Map<string, string>();
  return {
    animations,
    setAttribute: (name: string, value: string) => attributes.set(name, value),
    removeAttribute: (name: string) => attributes.delete(name),
    hasAttribute: (name: string) => attributes.has(name),
    getAnimations: () => animations,
  };
};

let report: (entries: { target: unknown; isIntersecting: boolean }[]) => void = () => {};
const observed = new Set<unknown>();
let saved: PropertyDescriptor | undefined;
let offscreen: { watch_offscreen: (node: unknown) => () => void; hold_if_offscreen: (node: unknown) => void };

before(async () => {
  saved = Object.getOwnPropertyDescriptor(globalThis, "IntersectionObserver");
  class FakeIntersectionObserver {
    constructor(callback: typeof report) {
      report = callback;
    }
    observe(node: unknown) {
      observed.add(node);
    }
    unobserve(node: unknown) {
      observed.delete(node);
    }
  }
  Object.defineProperty(globalThis, "IntersectionObserver", { configurable: true, value: FakeIntersectionObserver });
  offscreen = await bundle(['export { watch_offscreen, hold_if_offscreen } from "./src/components/offscreen.ts";'], []);
});

after(() => {
  if (saved) Object.defineProperty(globalThis, "IntersectionObserver", saved);
  else Reflect.deleteProperty(globalThis, "IntersectionObserver");
});

test("scripted animations pause while their element is off screen and resume when it comes back, CSS ones are left to the stylesheet", () => {
  const letters = [animation(), animation()];
  const sweep = animation(true);
  const node = element([...letters, sweep]);
  const unwatch = offscreen.watch_offscreen(node);
  assert.equal(observed.has(node), true);
  report([{ target: node, isIntersecting: false }]);
  assert.equal(node.hasAttribute("data-offscreen"), true);
  assert.deepEqual(letters.map((entry) => entry.playState), ["paused", "paused"]);
  assert.equal(sweep.playState, "running");
  letters[1]!.playState = "idle";
  report([{ target: node, isIntersecting: true }]);
  assert.equal(node.hasAttribute("data-offscreen"), false);
  assert.deepEqual(letters.map((entry) => entry.playState), ["running", "idle"]);
  unwatch();
  assert.equal(observed.has(node), false);
});

test("animations started while the element is off screen are held at once, and unwatching resumes them", () => {
  const node = element([]);
  const unwatch = offscreen.watch_offscreen(node);
  const fresh = animation();
  node.animations.push(fresh);
  offscreen.hold_if_offscreen(node);
  assert.equal(fresh.playState, "running");
  report([{ target: node, isIntersecting: false }]);
  const later = animation();
  node.animations.push(later);
  offscreen.hold_if_offscreen(node);
  assert.deepEqual([fresh.playState, later.playState], ["paused", "paused"]);
  unwatch();
  assert.equal(node.hasAttribute("data-offscreen"), false);
  assert.deepEqual([fresh.playState, later.playState], ["running", "running"]);
});
