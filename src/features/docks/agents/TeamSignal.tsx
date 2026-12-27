import { useRef } from "react";
import { use_offscreen_pause } from "../../../components/offscreen.ts";
import "./team.css";

export const TeamSignal = ({ running }: { running: boolean }) => {
  const root = useRef<HTMLSpanElement>(null);
  use_offscreen_pause(root, running);
  return (
    <span ref={root} className="team-signal" data-running={running} aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  );
};
