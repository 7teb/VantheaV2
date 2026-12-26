import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import { before_select_all } from "../shell/select-all.ts";

const page_rows = 48;

const recent_start = (count: number): number => Math.max(0, count - page_rows);

const measured_rows = 60;

const rows_above = (row: Element): HTMLElement[] => {
  const rows: HTMLElement[] = [];
  for (let node = row.previousElementSibling; node instanceof HTMLElement && rows.length < measured_rows; node = node.previousElementSibling) {
    rows.push(node);
  }
  return rows;
};

type RecentRows = { first: number; edge: RefObject<HTMLDivElement | null> };

export const use_recent_rows = (count: number, scroller: RefObject<HTMLDivElement | null>, content: RefObject<HTMLDivElement | null>): RecentRows => {
  const [start, set_start] = useState(() => recent_start(count));
  const first = Math.min(start, recent_start(count));
  if (first !== start) {
    set_start(first);
  }
  const edge = useRef<HTMLDivElement>(null);
  const held = useRef<{ row: Element; top: number } | null>(null);

  useLayoutEffect(() => {
    const anchor = held.current;
    held.current = null;
    if (!anchor || !scroller.current) {
      return;
    }
    const added = rows_above(anchor.row);
    for (const row of added) {
      row.style.contentVisibility = "visible";
    }
    scroller.current.scrollTop += anchor.row.getBoundingClientRect().top - anchor.top;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        for (const row of added) {
          row.style.contentVisibility = "";
        }
      }),
    );
  }, [first, scroller]);

  useLayoutEffect(() => {
    const mark = edge.current;
    const region = content.current;
    const node = scroller.current;
    if (first === 0 || !mark || !region || !node) {
      return;
    }
    const show_from = (next: number) => {
      const top = node.getBoundingClientRect().top;
      const row = [...region.children].find((child) => child !== mark && child.getBoundingClientRect().bottom > top);
      held.current = row ? { row, top: row.getBoundingClientRect().top } : null;
      set_start(next);
    };
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.at(-1)?.isIntersecting) {
          show_from(recent_start(first));
        }
      },
      { root: node, rootMargin: "1600px 0px 0px 0px" },
    );
    observer.observe(mark);
    const release = before_select_all(region, () => flushSync(() => show_from(0)));
    return () => {
      observer.disconnect();
      release();
    };
  }, [first, scroller, content]);

  return { first, edge };
};
