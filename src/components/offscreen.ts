import { useLayoutEffect, type RefObject } from "react";

const attribute = "data-offscreen";

const held = new WeakMap<Element, Animation[]>();

let observer: IntersectionObserver | null = null;

const scripted = (animation: Animation) => !("animationName" in animation) && !("transitionProperty" in animation);

const hold = (node: Element) => {
  const running = node.getAnimations({ subtree: true }).filter((animation) => scripted(animation) && animation.playState === "running");
  for (const animation of running) {
    animation.pause();
  }
  held.set(node, [...(held.get(node) ?? []), ...running]);
};

const release = (node: Element) => {
  for (const animation of held.get(node) ?? []) {
    if (animation.playState === "paused") {
      animation.play();
    }
  }
  held.delete(node);
};

const update = (entries: IntersectionObserverEntry[]) => {
  for (const entry of entries) {
    if (entry.isIntersecting) {
      entry.target.removeAttribute(attribute);
      release(entry.target);
    } else {
      entry.target.setAttribute(attribute, "");
      hold(entry.target);
    }
  }
};

export const watch_offscreen = (node: Element): (() => void) => {
  observer ??= new IntersectionObserver(update, { rootMargin: "200px" });
  observer.observe(node);
  return () => {
    observer?.unobserve(node);
    node.removeAttribute(attribute);
    release(node);
  };
};

export const hold_if_offscreen = (node: Element) => {
  if (node.hasAttribute(attribute)) {
    hold(node);
  }
};

export const use_offscreen_pause = (ref: RefObject<Element | null>, active = true) => {
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || !active) {
      return;
    }
    return watch_offscreen(node);
  }, [ref, active]);
};
