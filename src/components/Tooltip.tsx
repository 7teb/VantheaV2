import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { place_visible } from "./Floating.tsx";
import type { Placed, Placement } from "./placement.ts";
import "./Tooltip.css";

export type TooltipDetail = { name: string; value: string; mono?: boolean };

type TooltipProps = {
  label: string;
  hint?: string;
  note?: string;
  details?: TooltipDetail[];
  placement?: Placement;
  children: ReactNode;
};

const show_delay_ms = 450;

export const Tooltip = ({ label, hint, note, details = [], placement = "bottom-center", children }: TooltipProps) => {
  const anchor = useRef<HTMLSpanElement>(null);
  const bubble = useRef<HTMLDivElement>(null);
  const timer = useRef(0);
  const [visible, set_visible] = useState(false);
  const [placed, set_placed] = useState<Placed | null>(null);

  const show = (delay: number) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => set_visible(true), delay);
  };

  const hide = () => {
    window.clearTimeout(timer.current);
    set_visible(false);
    set_placed(null);
  };

  useEffect(() => () => window.clearTimeout(timer.current), []);

  useLayoutEffect(() => {
    const target = anchor.current?.firstElementChild;
    const node = bubble.current;
    if (!visible || !target || !node) {
      return;
    }
    const size = { width: node.offsetWidth, height: node.offsetHeight };
    set_placed(place_visible(target.getBoundingClientRect(), size, placement));
  }, [visible, placement, label, hint]);

  return (
    <span
      ref={anchor}
      className="tooltip-anchor"
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") {
          show(show_delay_ms);
        }
      }}
      onPointerLeave={hide}
      onFocus={(event) => {
        if (event.target.matches(":focus-visible")) {
          show(0);
        }
      }}
      onBlur={hide}
      onPointerDown={hide}
      onKeyDown={(event) => {
        if (event.key === "Escape" && visible) {
          event.preventDefault();
          hide();
        }
      }}
    >
      {children}
      {visible &&
        createPortal(
          <div
            ref={bubble}
            role="tooltip"
            className="tooltip raised-surface"
            data-placed={placed ? "true" : "false"}
            data-card={details.length > 0 || undefined}
            data-note={note !== undefined || undefined}
            style={{ left: placed?.left ?? 0, top: placed?.top ?? 0 }}
          >
            <span className="tooltip-label">{label}</span>
            {note && <span className="tooltip-note">{note}</span>}
            {hint && <kbd className="tooltip-hint">{hint}</kbd>}
            {details.length > 0 && (
              <dl className="tooltip-details">
                {details.map((detail) => (
                  <div key={detail.name} className="tooltip-detail">
                    <dt>{detail.name}</dt>
                    <dd data-mono={detail.mono || undefined}>{detail.value}</dd>
                  </div>
                ))}
              </dl>
            )}
          </div>,
          document.body,
        )}
    </span>
  );
};
