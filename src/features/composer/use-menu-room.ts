import { useLayoutEffect, type RefObject } from "react";

const smallest_room = 108;

const edge_gap = 18;

export const use_menu_room = (open: boolean, anchor: HTMLElement | null, panel: RefObject<HTMLElement | null>) => {
  useLayoutEffect(() => {
    const node = panel.current;
    if (!open || !anchor || !node) {
      return;
    }
    const fit = () => {
      const viewport = window.visualViewport;
      const rect = anchor.getBoundingClientRect();
      const above = rect.top - (viewport?.offsetTop ?? 0);
      const below = (viewport?.height ?? window.innerHeight) - above - rect.height;
      node.style.setProperty("--model-available", `${Math.max(smallest_room, Math.max(above, below) - edge_gap)}px`);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(anchor);
    window.addEventListener("resize", fit);
    window.visualViewport?.addEventListener("resize", fit);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", fit);
      window.visualViewport?.removeEventListener("resize", fit);
    };
  }, [open, anchor, panel]);
};
