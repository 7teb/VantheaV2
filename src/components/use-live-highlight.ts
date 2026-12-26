import { useRef } from "react";
import { highlighter } from "./use-highlight.ts";
import { use_lazy_module } from "./markdown-lazy.ts";

const pause_per_cost = 10;

const longest_pause_ms = 250;

export type LiveHighlight = { html: string; rest: string };

type Colored = { language: string; code: string; html: string; next: number };

export const use_live_highlight = (code: string, language: string, wanted: boolean): LiveHighlight | null => {
  const module = use_lazy_module(highlighter, wanted);
  const colored = useRef<Colored | null>(null);
  if (!wanted || !module) {
    return null;
  }
  const last = colored.current;
  const now = performance.now();
  if (!last || last.language !== language || !code.startsWith(last.code) || now >= last.next) {
    const html = module.highlight_code(code, language);
    if (html === null) {
      return null;
    }
    const done = performance.now();
    colored.current = { language, code, html, next: done + Math.min((done - now) * pause_per_cost, longest_pause_ms) };
  }
  const { html, code: covered } = colored.current as Colored;
  return { html, rest: code.slice(covered.length) };
};
