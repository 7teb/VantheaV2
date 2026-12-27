import { useRef } from "react";
import { use_offscreen_pause } from "../../components/offscreen.ts";
import "./TaskSpinner.css";

export const TaskSpinner = ({ turning }: { turning: boolean }) => {
  const root = useRef<HTMLSpanElement>(null);
  use_offscreen_pause(root, turning);
  return <span ref={root} className="task-spinner" data-turning={turning} aria-hidden="true" />;
};
