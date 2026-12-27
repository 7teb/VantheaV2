import { memo, useId, type JSX } from "react";
import { Aurora } from "./Aurora.tsx";
import { Coast } from "./Coast.tsx";
import { Kyoto } from "./Kyoto.tsx";
import { LakeCabin, Peaks, Stargazing } from "./MountainValley.tsx";
import { Orbit } from "./Orbit.tsx";
import { Rail } from "./Rail.tsx";
import { Tokyo } from "./Tokyo.tsx";
import { dark, fir_lit, fir_shape, ink, lettering_path, lit, mid, shade, white } from "./primitives.tsx";
import type { SceneId, SceneProps } from "./scene-types.ts";
import "./scenes.css";

const scenes: Record<SceneId, (props: SceneProps) => JSX.Element> = {
  kyoto: Kyoto,
  aurora: Aurora,
  orbit: Orbit,
  tokyo: Tokyo,
  coast: Coast,
  rail: Rail,
  cabin: LakeCabin,
  alpine: Peaks,
  observatory: Stargazing,
};

export const StartScene = memo(({ scene, lettered = true }: { scene: SceneId; lettered?: boolean }) => {
  const id = `scene${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const url = (name: string) => `url(#${id}${name})`;
  const Scene = scenes[scene];

  return (
    <svg className="start-scene" viewBox="0 0 640 240" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id={id + "type"} x1="0" x2="0" y1="0" y2="1">
          <stop stopColor={white} />
          <stop offset=".35" stopColor={lit} />
          <stop offset=".77" stopColor={ink} />
          <stop offset="1" stopColor={shade} />
        </linearGradient>
        <path id={id + "letters"} d={lettering_path} />
        <linearGradient id={id + "fade"}>
          <stop stopColor="white" stopOpacity="0" />
          <stop offset=".14" stopColor="white" stopOpacity=".78" />
          <stop offset=".27" stopColor="white" />
          <stop offset=".73" stopColor="white" />
          <stop offset=".87" stopColor="white" stopOpacity=".78" />
          <stop offset="1" stopOpacity="0" stopColor="white" />
        </linearGradient>
        <mask id={id + "edges"}>
          <rect width="640" height="240" fill={url("fade")} />
        </mask>
        <linearGradient id={id + "sun"} x2="0" y2="100%">
          <stop stopColor={white} />
          <stop offset=".45" stopColor={lit} />
          <stop offset=".92" stopColor={ink} />
        </linearGradient>
        <linearGradient id={id + "tail"} x2="100%" y2="0">
          <stop stopColor={lit} />
          <stop offset="1" stopColor={ink} stopOpacity="0" />
        </linearGradient>
        <radialGradient id={id + "aura"}>
          <stop stopColor={ink} stopOpacity=".35" />
          <stop offset=".43" stopColor={ink} stopOpacity=".16" />
          <stop offset="1" stopColor={ink} stopOpacity="0" />
        </radialGradient>
        <pattern id={id + "hatch"} patternUnits="userSpaceOnUse" width="4.3" height="4.3">
          <path d="M-1 1L1 -1M0 4.3L4.3 0M3.3 5.3L5.3 3.3" stroke={mid} strokeWidth=".94" />
        </pattern>
        <pattern id={id + "reverse"} patternUnits="userSpaceOnUse" width="4" height="4">
          <path d="M-1 3L1 5M0 0L4 4M3 -1L5 1" stroke={shade} strokeWidth="1.05" />
        </pattern>
        <pattern id={id + "stipple"} patternUnits="userSpaceOnUse" width="5.3" height="4.9">
          <circle cx="1" cy="1" fill={mid} r=".79" />
          <circle cx="3.7" cy="3.5" r=".61" fill={ink} />
        </pattern>
        <g id={id + "tree"}>
          <path d={fir_shape} fill={dark} stroke={mid} strokeWidth="1.3" />
          <path d={fir_lit} fill={mid} />
          <path d="M0 -63v55m3-43 4 6m-2 10 4 5m-6 3 5 6m-15 4 4-4" stroke={shade} strokeWidth="1.6" />
        </g>
        <g id={id + "back"}>
          <path d={fir_shape} fill={shade} />
          <path d={fir_lit} fill={ink} opacity=".45" />
        </g>
        <path id={id + "star"} d="M0 -6L1 -1 5 0 1 1 0 6 -1 1 -5 0 -1 -1Z" fill={white} />
      </defs>
      <g mask={url("edges")}>
        <Scene id={id} lettered={lettered} />
      </g>
    </svg>
  );
});
