import type { SceneProps } from "./scene-types.ts";
import { base, dark, forest, low, shade, mid, ink, lit, white, random, stars, Stand, Mark } from "./primitives.tsx";

export const Rail = ({ id, lettered }: SceneProps) => {
  const url = (s: string) => "url(#" + id + s + ")";
  const snow = random(7721);
  return (
    <g>
      <defs>
        <linearGradient id={id + "shadow"} x1="0" x2="0" y1="0" y2="1">
          <stop stopColor={base} stopOpacity="0" />
          <stop offset=".48" stopColor={base} stopOpacity=".46" />
          <stop offset="1" stopColor={base} stopOpacity=".24" />
        </linearGradient>
        <linearGradient id={id + "fog"} x1="0" x2="0" y1="0" y2="1">
          <stop stopColor="white" />
          <stop offset=".74" stopColor="white" />
          <stop offset=".84" stopColor="white" stopOpacity=".84" />
          <stop offset=".96" stopColor="white" stopOpacity="0" />
        </linearGradient>
        <mask id={id + "vb"}>
          <rect width="640" height="240" fill={url("fog")} />
        </mask>
        <pattern id={id + "stones"} width="11" height="6" patternUnits="userSpaceOnUse">
          <path d="M0 0h11M0 3h11M3 0v3m5 0v3" stroke={shade} strokeWidth=".7" />
        </pattern>
        <g id={id + "arch"}>
          <path d="M0 153H61V233H55L53 184C53 152 8 152 8 184L6 233H0Z" fill={low} />
          <path d="M0 153H61V233H55L53 184C53 152 8 152 8 184L6 233H0Z" fill={url("stones")} />
          <path d="M4 227L6 183C6 150 55 150 55 183L57 227" stroke={mid} strokeWidth="2.5" />
          <path d="M6 227L8 183C8 152 53 152 53 183L55 227" stroke={ink} strokeWidth="1.1" />
          <path d="M10 225L12 184Q12 165 35 161C20 158 8 169 8 183L6 225Z" fill={forest} />
          <path
            d="M30 154v10m-9-8 3 8m-11-3 5 7m-11 0 7 5m-10 4 8 1m27-17 1-4m6 11 4-6m1 10 5-2"
            stroke={forest}
            strokeWidth="1.5"
          />
        </g>
        <g id={id + "car"}>
          <path d="M0 146v-15l3-3h67l3 3v15Z" fill={dark} stroke={mid} />
          <path d="M-1 131h75m-73 12h70M4 127h63" stroke={ink} strokeWidth="1.3" />
          <path d="M4 133v9m64-9v9" stroke={shade} />
          {Array.from({ length: 9 }, (_, i) => (
            <rect
              key={i}
              x={7 + 6.6 * i}
              y="134"
              width="4.3"
              height="6.1"
              rx=".7"
              fill={[white, mid, ink, lit, shade, white, ink][i % 7]}
            />
          ))}
          <path d="M-4 146h84m-74 2h10m41 0h10" stroke={mid} strokeWidth="1.65" />
        </g>
      </defs>
      <g mask={url("vb")}>
        <ellipse cx="273" cy="111" rx="226" ry="107" fill={url("aura")} />
        <g fill={lit}>{stars}</g>
        <g transform={lettered ? "translate(322 89)" : "translate(322 106) scale(1.24)"}>
          <circle r="71" fill={url("sun")} opacity={lettered ? 0.32 : 0.93} />
          <path
            d="M-82-36h51m-59 5h34m87-12h63M-97-23h72M-80-9h49m75-11h48M-84 6h162m-156 10h156m-168 11h173"
            stroke={dark}
            strokeWidth="2"
          />
        </g>
        <path
          d="M72 114l35-43 13-1 7-11 20 24 11-2 14 15 34-45 21 24 12-4 58 51 9-6 28 12 21-4 38-42 14 6 31-37 16 17 10-1 13 14 17-11 40 39 40-27 56 41v109H0Z"
          fill={forest}
          stroke={shade}
          strokeWidth="1.3"
        />
        <path
          d="M66 124l40-53 14-1 7-11 20 24 11-2 14 15 34-45 21 24 12-4 58 51 9-6 28 12 21-4 38-42 14 6 31-37 16 17 10-1 13 14 17-11 40 39 40-27 56 41v109H0Z"
          fill={url("stipple")}
          opacity=".5"
        />
        <path
          d="M90 95l16-24 14-1 7-11 20 24-19-17-10 17 1-8-10 2-3 6Zm91-10 25-34 21 24 12-4 19 16-22-9-7 6-10-11-15-16-9 24-2-10Zm208 2 4-5 14 6 31-37 16 17 10-1 13 14-15-9-6 4-16-18-8 18 2-11-24 29Z"
          fill={mid}
        />
        {lettered && (
          <>
            <rect width="640" height="148" fill={url("shadow")} />
            <Mark id={id} x={109} y={65} w={422} />
          </>
        )}
        <path
          d="M0 145l96-49 57 43 23-5 46 18 70 31 66-4 73-25 34-21 27 3 54-45 19 6 43-21 32 42v115H0Z"
          fill={low}
          stroke={shade}
        />
        <path d="M28 148l45-17 51 19 19-4 109 40 40 7 75 4 51-18 37-30 27-9 77-15 80 46v84H0Z" fill={url("reverse")} />
        <Stand
          trees={Array.from({ length: 64 }, (_, i) => [
            i * 10,
            223,
            13 + snow() * 31 + 67 * Math.pow(Math.abs(i - 32) / 32, 1.9),
          ])}
          id={id + "back"}
        />
        {Array.from({ length: 8 }, (_, i) => (
          <use key={i} href={"#" + id + "arch"} x={76 + 61 * i} />
        ))}
        <path d="M53 152H588" stroke={low} strokeWidth="7" />
        <path d="M53 150H588m-535 5H588" stroke={lit} strokeWidth="1.2" />
        <path d="M90 152H558" stroke={mid} strokeDasharray="1 3" strokeWidth="2" />
        <g className="scene-train">
          {[97, 174, 251, 328].map((x) => (
            <use key={x} href={"#" + id + "car"} x={x} />
          ))}
          <g transform="translate(405 149)">
            <path d="M0-8v-15h25v6h42v5h5v5h-8v4H19v-5Z" fill={dark} stroke={ink} strokeWidth="1.3" />
            <path d="M-2-24h29M50-18v-9l-3-4h13l-3 4v9M34-17v-6h6v6" stroke={lit} fill={forest} strokeWidth="1.25" />
            <path d="M5-20h7v8H5ZM15-20h6v8h-6Z" fill={lit} />
            <path d="M26-11h39m-9 0v-5m5 0v5m5 3 9 7H65m-65-5h64" stroke={mid} strokeWidth="1.5" />
            {[7, 17, 28, 40, 52, 61].map((x, i) => (
              <circle key={x} cx={x} cy="-4" r={i > 1 && i < 5 ? 5 : 3.4} fill={dark} stroke={ink} strokeWidth="1" />
            ))}
            <path d="M28-4h24" stroke={lit} strokeWidth="1.25" />
            <path d="M71-11L127-20v17Z" fill={url("tail")} opacity=".56" />
            <circle cx="71" cy="-10" r="2.4" fill={white} className="scene-beam" />
            <g className="scene-plume">
              <path
                d="M54-31q4-8-5-11-1-12-17-9-3-9-19-7-8-7-29-3-11-6-44 1 36-1 48 6 9 8 26 6 4 7 21 7 6 8 19 10Z"
                fill={lit}
                opacity=".32"
              />
              <path d="M54-33q-4-10-26-12-9-8-42-10m59 5q-15-4-19-3-8-7-26-6" stroke={white} opacity=".66" />
            </g>
          </g>
        </g>
        <path
          d="M0 119l40 6 42 17 66 8 23 19 40 45 11 26H0ZM640 111l-59 12-34 22-38 7-29 37-58 43h218Z"
          fill={dark}
          stroke={mid}
          strokeWidth="1.3"
        />
        <path
          d="M0 119l40 6 42 17 66 8 23 19 40 45 11 26H0ZM640 111l-59 12-34 22-38 7-29 37-58 43h218Z"
          fill={url("hatch")}
        />
        <Stand
          id={id + "tree"}
          trees={[
            [30, 168, 60],
            [41, 165, 85],
            [61, 157, 53],
            [80, 166, 116],
            [90, 172, 78],
            [112, 161, 53],
            [131, 168, 46],
            [144, 176, 38],
            [165, 188, 47],
            [181, 201, 30],
            [189, 212, 51],
          ]}
        />
        <Stand
          id={id + "tree"}
          right
          trees={[
            [460, 216, 62],
            [474, 197, 54],
            [500, 181, 38],
            [516, 157, 44],
            [542, 163, 66],
            [566, 161, 103],
            [579, 159, 61],
            [592, 149, 75],
            [611, 153, 51],
          ]}
        />
      </g>
      <path d="M89 183h74m35 22h84m-62 7h115m34 0h49m-155 9h52m145-31h120m-56-6h57" stroke={shade} />
      <g className="scene-beam" fill={lit}>
        {Array.from({ length: 92 }, (_, i) => (
          <circle key={i} cx={38 + snow() * 564} cy={22 + snow() * 169} r={0.5 + snow() * 0.86} />
        ))}
      </g>
    </g>
  );
};
