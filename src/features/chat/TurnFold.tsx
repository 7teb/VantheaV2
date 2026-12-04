import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject, type TransitionEvent } from "react";
import { agents_store } from "../../state/agents.ts";
import { turn_folds_store } from "../../state/turn-folds.ts";
import { use_store } from "../../state/use-store.ts";
import { holds_turn } from "../../state/workflows-reduce.ts";
import { workflows_store } from "../../state/workflows.ts";
import type { TurnShape } from "./turn-shape.ts";
import { keep_in_view } from "./use-follow-bottom.ts";
import "./TurnFold.css";

const keep_answer_in_view = (frame: Element) => {
  const items = Array.from(frame.children);
  const last = items.findLastIndex((item) => item.getAttribute("data-folded") === "true");
  const after = items[last + 1];
  if (last >= 0 && after) {
    keep_in_view(after, "when_reading");
  }
};

export type TurnFoldState = { folded: boolean; foldable: boolean; holding: boolean };

export const use_turn_folded = (chat_id: string, leader_id: string, shape: TurnShape, frame: RefObject<HTMLDivElement | null>): TurnFoldState => {
  const chosen = use_store(turn_folds_store, (state) => state[chat_id]?.[leader_id]);
  const agents_running = use_store(agents_store, (state) => shape.runs.some((ref) => state.known_runs[ref.run_id]?.status === "running"));
  const workflow_running = use_store(workflows_store, (state) => holds_turn(state, shape.workflows));
  const holding = agents_running || workflow_running;
  const foldable = shape.foldable && !holding;
  const folded_before = useRef(foldable);
  useLayoutEffect(() => {
    const folding = foldable && !folded_before.current && chosen === undefined;
    folded_before.current = foldable;
    if (folding && frame.current) {
      keep_answer_in_view(frame.current);
    }
  }, [foldable, chosen, frame]);
  return { folded: foldable && (chosen ?? true), foldable, holding };
};

type FoldItemProps = { folded: boolean; text?: boolean; children: ReactNode };

export const FoldItem = ({ folded, text, children }: FoldItemProps) => {
  const [view, set_view] = useState({ folded, seen: !folded, settled: !folded });
  if (view.folded !== folded) {
    set_view({ folded, seen: view.seen || !folded, settled: false });
  }
  const settle = (event: TransitionEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget && !folded) {
      set_view((current) => (current.settled ? current : { ...current, settled: true }));
    }
  };
  return (
    <div className="turn-fold-item" data-folded={folded} data-settled={view.settled} data-text={text || undefined} inert={folded} onTransitionEnd={settle}>
      <div className="turn-fold-clip">{view.seen && children}</div>
    </div>
  );
};
