import type { CSSProperties } from "react";
import { class_names } from "./class-names.ts";
import "./Slider.css";

type SliderProps = {
  value: number;
  min: number;
  max: number;
  step?: number;
  on_change: (value: number) => void;
  label: string;
  value_text?: string;
  className?: string;
};

export const Slider = ({ value, min, max, step = 1, on_change, label, value_text, className }: SliderProps) => {
  const span = max - min;
  const fill = span > 0 ? ((value - min) / span) * 100 : 0;
  return (
    <div className={class_names("slider", className)} style={{ "--fill": `${fill}%` } as CSSProperties}>
      <input
        type="range"
        className="slider-input"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        aria-valuetext={value_text}
        onChange={(event) => on_change(Number(event.target.value))}
      />
    </div>
  );
};
