import { useRef } from "react";
import { agent_blooms, agent_tints, type AgentBloom, type AgentTint } from "./agent-blooms.tsx";
import { class_names } from "./class-names.ts";
import type { IconProps } from "./icons-base.tsx";
import { use_offscreen_pause } from "./offscreen.ts";
import "./critters.css";

type Glyph = { kind: "mark" } | { kind: "bloom"; bloom: AgentBloom };

const mark: Glyph = { kind: "mark" };

const glyphs: Glyph[] = [mark, ...agent_blooms.map((bloom): Glyph => ({ kind: "bloom", bloom }))];

const name_hash = (name: string): number => {
  let hash = 0x811c9dc5;
  for (let index = 0; index < name.length; index += 1) {
    hash ^= name.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x45d9f3b);
  hash ^= hash >>> 16;
  return hash >>> 0;
};

const glyph_key = (glyph: Glyph): string => {
  switch (glyph.kind) {
    case "mark":
      return "mark";
    case "bloom":
      return glyph.bloom.key;
  }
};

const glyph_tint = (glyph: Glyph, hash: number): AgentTint => {
  switch (glyph.kind) {
    case "mark":
      return "amber";
    case "bloom":
      return agent_tints[(hash >>> 8) % agent_tints.length] as AgentTint;
  }
};

type CritterIconProps = { name: string | null; running?: boolean; className?: string };

export const CritterIcon = ({ name, running = false, className }: CritterIconProps) => {
  const root = useRef<SVGSVGElement>(null);
  use_offscreen_pause(root, running);
  const hash = name === null ? 0 : name_hash(name);
  const glyph = name === null ? mark : (glyphs[hash % glyphs.length] as Glyph);
  const tint = name === null ? undefined : glyph_tint(glyph, hash);
  const shared = {
    ref: root,
    "aria-hidden": true,
    focusable: false,
    className: class_names("critter", running && "is-running", className),
    "data-shape": glyph.kind,
    "data-glyph": name === null ? undefined : glyph_key(glyph),
    "data-tint": tint,
  };
  if (glyph.kind === "mark") {
    return (
      <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeLinejoin="round" {...shared}>
        <path d="M7.2 2C7.7 1.4 8.3 1.4 8.8 2 11.8 4.6 13.5 7.4 13.5 11.5V12.6C13.5 13.4 12.8 13.8 12.1 13.4L8 11.5 3.9 13.4C3.2 13.8 2.5 13.4 2.5 12.6V11.5C2.5 7.4 4.2 4.6 7.2 2Z" />
        <path d="M6.5 6v3M9.5 6v3" />
      </svg>
    );
  }
  return (
    <svg width={16} height={16} viewBox="0 0 24 24" fill="currentColor" {...shared}>
      {glyph.bloom.body}
    </svg>
  );
};

export const CritterMark = ({ className }: IconProps) => <CritterIcon name={null} className={className} />;
