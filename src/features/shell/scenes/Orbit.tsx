import type { SceneProps } from "./scene-types.ts";
import { base, dark, forest, low, shade, mid, ink, lit, white, random, stars, Mark } from "./primitives.tsx";

export const Orbit = ({ id }: SceneProps) => {
  const url = (s: string) => "url(#" + id + s + ")";
  const noise = random(872);
  const rings = (
    <>
      <ellipse rx="254" ry="33" stroke={mid} strokeWidth=".95" />
      <ellipse rx="243" ry="31.2" stroke={low} strokeWidth="4" />
      <ellipse rx="247" ry="32" stroke={ink} strokeWidth="1.8" />
      <ellipse rx="235" ry="29" stroke={lit} strokeWidth="2.6" />
      <ellipse rx="227" ry="28" stroke={mid} strokeWidth=".9" />
      <ellipse rx="206" ry="25" stroke={shade} strokeWidth="3.5" />
      <ellipse rx="214" ry="26" stroke={ink} strokeWidth="1" strokeDasharray=".75 2" />
    </>
  );
  const ground =
    "M0 197L48 173 79 175 114 155 139 162 150 159 174 167 192 155 220 159 253 147 264 149 274 146 293 149 321 145 330 147 359 144 378 151 401 153 416 159 429 155 453 160 474 149 487 147 510 155 528 153 576 178 603 176 640 193V238H0Z";
  return (
    <g>
      <defs>
        <linearGradient id={id + "plume"} x1="0" x2=".28" y1="0" y2="1">
          <stop stopColor={white} />
          <stop offset=".08" stopColor={ink} />
          <stop offset=".25" stopColor={shade} />
          <stop offset=".62" stopColor={forest} />
          <stop offset="1" stopColor={base} />
        </linearGradient>
        <linearGradient id={id + "arc"} x1="0" x2="0" y1="0" y2="1">
          <stop stopColor={ink} />
          <stop offset=".26" stopColor={shade} />
          <stop offset="1" stopColor={base} stopOpacity="0" />
        </linearGradient>
        <radialGradient id={id + "orbshadow"} cx=".74" cy=".66" r=".74">
          <stop stopColor={dark} />
          <stop offset=".65" stopColor={base} stopOpacity=".84" />
          <stop offset=".98" stopColor={dark} stopOpacity="0" />
        </radialGradient>
        <clipPath id={id + "sphere"}>
          <circle r="84" />
        </clipPath>
        <clipPath id={id + "front"}>
          <rect x="-260" y="0" width="520" height="45" />
        </clipPath>
        <linearGradient id={id + "planetfade"} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="white" />
          <stop offset=".78" stopColor="white" />
          <stop offset=".95" stopColor="white" stopOpacity=".06" />
          <stop offset="1" stopColor="white" stopOpacity="0" />
        </linearGradient>
        <mask id={id + "smooth"}>
          <rect width="640" height="240" fill={url("planetfade")} />
        </mask>
      </defs>
      <ellipse cx="317" cy="106" rx="253" ry="110" fill={url("aura")} opacity=".73" />
      <g fill={lit}>
        {stars}
        {Array.from({ length: 135 }, (_, i) => (
          <circle
            key={i}
            cx={15 + 610 * noise()}
            cy={12 + 152 * noise()}
            r={0.25 + noise() * 0.78}
            opacity={0.22 + noise() * 0.7}
          />
        ))}
      </g>
      <g fill="none" stroke={mid} strokeWidth=".95">
        <path opacity=".6" d="M56 93Q289-14 570 119M132 167Q305-30 475 18" strokeDasharray="1 4" />
        <path d="M282 158C140 184 7 211 85 159M446 77Q609 25 548 20" opacity=".8" />
      </g>
      <path d="M151 49l90-41m161 37 74-31M80 142l55-26m-2-55 23-10" stroke={url("tail")} strokeWidth="1.2" />
      <g className="scene-beam">
        {[
          [83, 92, 0.88],
          [154, 48, 0.85],
          [214, 38, 0.51],
          [408, 45, 0.8],
          [510, 32, 1.14],
          [577, 101, 0.71],
          [257, 15, 0.74],
          [532, 156, 0.65],
        ].map(([x, y, s]) => (
          <use key={x} href={"#" + id + "star"} transform={`translate(${x} ${y}) scale(${s})`} />
        ))}
      </g>
      {[
        [159, 31, 13],
        [451, 29, 6],
        [552, 111, 18],
        [105, 153, 6],
      ].map(([x, y, r]) => (
        <g key={x} transform={`translate(${x} ${y}) rotate(-39)`}>
          <circle r={r} fill={url("plume")} />
          <circle r={r} fill={url("orbshadow")} />
          <path d={`M-${r} 0a${r} ${r} 0 0 1 ${r * 2} 0`} stroke={ink} strokeWidth=".85" />
        </g>
      ))}
      <g transform="translate(321 112) rotate(-13)">{rings}</g>
      <g transform="translate(324 105) rotate(-12)">
        <circle r="85.9" fill={ink} opacity=".42" />
        <circle r="84" fill={url("plume")} />
        <g clipPath={url("sphere")}>
          {Array.from({ length: 47 }, (_, i) => {
            const y = -78 + i * 3.3;
            return (
              <path
                key={i}
                d={`M-94 ${y}q86 ${3 + noise() * 16} 188 0`}
                stroke={i % 4 === 0 ? white : i % 2 ? low : ink}
                strokeWidth={0.45 + noise() * 2.2}
                opacity={0.23 + noise() * 0.48}
              />
            );
          })}
          <path
            d="M-91 -59q60 22 107 12t88-17m-197 22q44 17 102 11t103-20m-215 30q118 35 212-5"
            stroke={ink}
            opacity=".38"
            strokeWidth="4"
          />
          <circle r="84.5" fill={url("orbshadow")} />
          <path d="M-88 -10Q-67 -94 13-84" fill="none" stroke={white} strokeWidth="1.7" />
        </g>
      </g>
      <Mark id={id} x={105} y={65} w={430} />
      <g transform="translate(321 112) rotate(-13)" clipPath={url("front")}>
        <ellipse rx="241" ry="30" stroke={base} strokeWidth="6.8" opacity=".83" />
        {rings}
        <path d="M75 28Q201 23 233 6" stroke={white} strokeWidth="1.6" className="scene-beam" />
      </g>
      <g className="scene-beam">
        <use href={"#" + id + "star"} x="483" y="98" />
        <use href={"#" + id + "star"} x="231" y="166" />
      </g>
      <g mask={url("smooth")}>
        <path d="M0 233Q296 51 640 225V240H0Z" fill={url("arc")} stroke={lit} strokeWidth="1.65" />
        <path d="M0 224Q296 46 640 216" stroke={ink} opacity=".6" strokeWidth=".9" />
        <path d={ground} fill={forest} stroke={ink} strokeWidth="1.4" />
        <path d={ground} fill={url("reverse")} />
        <path
          d="M8 209l106-54-16 29 41-22-9 10 51 10 72-35-16 17 33-10-19 18 108-28-30 11 62-2-31 6 62 12 52-22-27 21 49-6-24 13 56-24 100 48v39H8Z"
          fill={dark}
        />
        <path
          d="M32 200l83-45-24 22 37-9-26 14-7-3-31 12Zm120-23 40-22-9 13-15-1Zm65-10 36-20-10 13-6-3Zm68-12 36-10-9 5-11-1Zm73-11 20 7-14-1-10 5Zm79 24 37-19-9 11-2-3Zm57 4 34-19-6 10-10 1-7 6Z"
          fill={mid}
        />
        <g stroke={shade} strokeWidth="1.35">
          <path d="M75 201l60-18 51-6 34-9 28 1m90-9 65 6 22 8 33 2 80 29m-331 6 68-4 42-18 34 3 23 6 67 5M31 214l60-14 66 3 42-7 36-9 44-1" />
        </g>
        {Array.from({ length: 32 }, (_, i) => (
          <ellipse
            key={i}
            cx={85 + noise() * 483}
            cy={182 + noise() * 38}
            rx={2 + noise() * 11}
            ry={0.35 + noise() * 1.15}
            fill={i % 4 === 1 ? mid : shade}
            opacity=".68"
          />
        ))}
        <g transform="translate(175 170)" strokeLinejoin="round" strokeWidth="1.55">
          <path d="M0-1l6-20L15 0Zm6-18L22-39" stroke={ink} fill={dark} />
          <path d="M-10-35Q-5-8 26-11Z" fill={low} stroke={lit} />
          <path d="M-10-35Q5-13 26-11M-10-35L22-39 26-11" stroke={mid} />
          <circle cx="22" cy="-39" r="2" fill={white} className="scene-beam" />
        </g>
      </g>
    </g>
  );
};
