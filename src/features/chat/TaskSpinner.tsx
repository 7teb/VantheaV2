import { useRef, type CSSProperties } from "react";
import { use_offscreen_pause } from "../../components/offscreen.ts";
import "./TaskSpinner.css";

const dots = Array.from({ length: 8 }, (_, index) => index);

export const TaskSpinner = ({ turning }: { turning: boolean }) => {
  const root = useRef<HTMLSpanElement>(null);
  use_offscreen_pause(root, turning);
  return (
    <span ref={root} className="task-spinner" data-turning={turning} aria-hidden="true">
      {dots.map((dot) => (
        <i key={dot} style={{ "--turn": `${(dot + 1) * 45}deg` } as CSSProperties} />
      ))}
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" focusable="false">
        <circle cx="8" cy="8" r="6.25" pathLength="360" strokeDasharray="200 160" strokeDashoffset="-45" />
      </svg>
    </span>
  );
};
