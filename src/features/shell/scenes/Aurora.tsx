import type { SceneProps } from "./scene-types.ts";
import { dark, forest, low, shade, mid, ink, lit, random, stars, Ripples, Stand, Mark } from "./primitives.tsx";
import { Cabin, bank_right, bank_left } from "./MountainDetails.tsx";

export const Aurora = ({ id }: SceneProps) => {
  const url = (s: string) => "url(#" + id + s + ")";
  const terrain =
    "M0 162L48 132 64 134 101 111 112 112 130 90 140 98 151 97 164 112 176 114 196 130 211 116 219 117 229 108 245 126 262 121 273 132 292 130 304 138 322 130 330 132 358 114 365 115 379 97 392 111 398 110 410 122 432 107 441 113 459 94 470 97 484 86 510 118 524 104 537 115 567 108 585 126 626 145 640 139V179H0Z";
  const hills =
    "M0 160l81-42 30 19 11-2 28 11 31-9 12 4 22-4 35 13 13-1 35 10 54-13 19 1 36-14 40 14 31-12 30 2 44-16 20 9 44-5 24 6V181H0Z";
  const r = random(71);
  const row = Array.from({ length: 105 }, (_, i) => {
    const x = i * 6.02 + 6;
    return [x, 179, Math.round(7 + Math.pow(Math.abs(x - 335) / 320, 1.4) * 44 + r() * 13)];
  });
  const reflection = random(219);
  const curtains = Array.from({ length: 89 }, (_, i) => {
    const t = i / 88,
      x = 70 + t * 500,
      y = 55 + Math.sin(t * 7 - 1) * 11 + Math.sin(t * 13 + 0.4) * 14 + Math.cos(t * 6) * 8;
    return (
      <path
        key={i}
        d={`M${x} ${y + 24}l${29 + t * 27} ${-45 - 24 * r()}`}
        stroke={url("rays")}
        strokeWidth={1 + 5 * r()}
        opacity={(0.14 + r() * 0.45) * Math.sin(t * Math.PI)}
      />
    );
  });
  return (
    <g>
      <defs>
        <linearGradient id={id + "silk"} x1="0" x2="0" y1="0" y2="1">
          <stop stopColor="white" stopOpacity="0" />
          <stop offset=".47" stopColor="white" stopOpacity=".93" />
          <stop offset="1" stopColor="white" stopOpacity="0" />
        </linearGradient>
        <mask id={id + "silkedge"}>
          <rect width="640" height="134" fill={url("silk")} />
        </mask>

        <linearGradient id={id + "rays"} x1="0" x2="0" y1="0" y2="1">
          <stop stopColor={ink} stopOpacity="0" />
          <stop offset=".62" stopColor={ink} stopOpacity=".55" />
          <stop offset="1" stopColor={lit} stopOpacity="0" />
        </linearGradient>
        <linearGradient id={id + "nord"} x1="0" x2=".13" y1="1" y2="0">
          <stop stopColor={ink} stopOpacity="0" />
          <stop offset=".33" stopColor={ink} stopOpacity=".48" />
          <stop offset=".6" stopColor={mid} stopOpacity=".19" />
          <stop offset="1" stopColor={ink} stopOpacity="0" />
        </linearGradient>
        <linearGradient id={id + "lake"} x1="0" x2="0" y1="0" y2="1">
          <stop stopColor={shade} stopOpacity=".6" />
          <stop offset=".32" stopColor={low} stopOpacity=".45" />
          <stop offset="1" stopColor={dark} stopOpacity="0" />
        </linearGradient>
        <clipPath id={id + "broken"}>
          {Array.from({ length: 20 }, (_, i) => (
            <rect
              key={i}
              x={92 + reflection() * 22 + i * 1.3}
              width={424 + reflection() * 31 - i * 3.1}
              y={179 + i * 1.95}
              height={(0.42 + reflection() * 1.35) * (1 - i * 0.04)}
            />
          ))}
        </clipPath>
      </defs>
      <ellipse cx="314" cy="104" rx="264" ry="104" fill={url("aura")} opacity=".76" />
      <g fill={lit}>{stars}</g>
      <g mask={url("silkedge")} className="scene-lights">
        <path fill={url("nord")} opacity=".62" d="M0 105Q103 26 180 53T297 46Q383 3 449 38T640 25V0H0Z" />
        <path fill={url("nord")} d="M0 94Q95 57 177 81C264 109 284 24 372 56Q458 93 640 43V0H0Z" />
        {curtains}
        <path
          d="M119 69Q184 104 265 67T394 63M315 55C386 43 411 98 546 47"
          fill="none"
          stroke={mid}
          opacity=".46"
          strokeWidth="1"
        />
      </g>
      <g className="scene-beam">
        {[
          [93, 66, 0.8],
          [209, 27, 0.73],
          [245, 59, 0.8],
          [344, 20, 0.96],
          [414, 39, 0.63],
          [540, 76, 0.56],
          [151, 40, 1.05],
        ].map(([x, y, s]) => (
          <use key={x} href={"#" + id + "star"} transform={`translate(${x} ${y}) scale(${s})`} />
        ))}
      </g>
      <g opacity=".95" transform="translate(467 26) scale(.8)">
        <path d="M7-18A20 20 0 1 0 22 11A22 22 0 0 1 7-18Z" fill={url("sun")} />
        <path d="M-39 6h35m-45 3h23m38-2h18" stroke={mid} strokeWidth=".95" />
      </g>
      <path d="M169 39l-47 15m207-44-44 18m251 12-28 9" stroke={url("tail")} strokeWidth="1.25" />
      <Mark id={id} x={101} y={49} w={438} />
      <path d={terrain} fill={low} />
      <path d={terrain} fill={url("hatch")} opacity=".78" />
      <path
        d="M73 151l57-61-15 33 8-3-15 27 16-8-10 21zm57-61 8 24-3 15 11-10 9 22 24-2-26 16-32-3Zm64 50 35-32-5 21-4-1-12 19Zm101 20 84-63-8 22-9 11 8-4-18 25Zm86-53 11 4 6-1 12 12 13-9 26 32-28 1-22-9-3 7Zm103-21-19 48 10-9-8 15 27-9 23 11Z"
        fill={shade}
      />
      <path
        d="M130 90l-12 36 12-3-18 42 61-6-21-13 4-6-11-3-6-21 2 3Zm99 18-3 20 10 12-5-3 7 11 27-2-22-16Zm150-11 13 14 6-1 12 12 9-5-14 14-14-12 2 10Zm105-11-7 19 6-5-4 17 21 21 14-13Z"
        fill={forest}
      />
      <path
        d="M29 143l72-32 11 1 18-22 10 8 11-1 13 15 12 2 20 16 15-14 8 1 10-9 16 18 17-5 11 11 19-2 12 8 18-8 8 2 28-18 7 1 14-18 13 14 6-1 12 12 22-15 9 6 18-19 11 3 14-11 26 32 14-14 13 11 30-7 18 18 41 19"
        stroke={ink}
        strokeWidth="1.65"
        strokeLinejoin="round"
      />
      <path
        d="M98 116l14-4 18-22 10 8 11-1 13 15 12 2 10 9-14-6-5 2-17-16-3 5-11-8-5-5-11 15-2-2-5 10-9-2-22 13Zm99 15 14-15 8 1 10-9 16 18-9-5-6-8-7 15-4-7-8 2-6 7Zm137 2 24-19 7 1 14-18 13 14 6-1 12 12-14-7-3 5-13-17-6 14-3-3-8 10-2-5ZM434 119l25-25 11 3 14-11 26 32-12-9-5 1-8-18-8 14-2-6-6 4-9-5-6 13-1-5Z"
        fill={lit}
      />
      <path
        d="M108 127l12-16m9-7-5 15 6-6-1 9m15-14 6 7m12 6 11 11m42-10-12 15m27-14 6 10m120-10-13 14m36-24-9 15 7-6m88-17-11 17m25-15-9 15m35-4 9 10"
        stroke={ink}
        opacity=".85"
      />
      <path d={hills} fill={dark} stroke={shade} />
      <path d={hills} fill={url("stipple")} opacity=".56" />
      <Stand trees={row} id={id + "back"} />
      <path fill={forest} d="M0 177V143l89 1 44-5 53 24 31 1 51 9h138l69-15 33 6 77-28 55 5v38H0Z" />
      <path d="M25 177H614V226H25Z" fill={url("lake")} />
      <g clipPath={url("broken")} opacity=".28">
        <g transform="translate(0 245) scale(1 -.52)">
          <Mark id={id} x={101} y={49} w={438} fill={ink} />
        </g>
      </g>
      <path d="M19 178h595m-516 4h31m89-1h48m20 1h91m63-1h135" stroke={shade} strokeWidth="1.3" />
      <g fill={mid}>
        <Ripples x={315} n={92} span={460} top={180} depth={26} seed={113} />
      </g>
      <g className="scene-water" fill={lit}>
        <Ripples x={414} n={22} span={73} top={180} depth={20} seed={194} />
        <Ripples x={275} n={15} span={148} top={184} depth={12} seed={91} />
      </g>
      <Stand trees={bank_right.map(([x, y, h]) => [x - 16, y + 33, h * 0.81])} id={id + "tree"} right />
      <Stand trees={bank_left.map(([x, y, h]) => [x - 4, y + 33, h * (x < 113 ? 1.36 : 0.77)])} id={id + "tree"} />
      <Stand
        trees={[
          [335, 177, 22],
          [350, 176, 35],
          [356, 177, 27],
          [367, 176, 45],
          [449, 176, 32],
          [460, 176, 46],
        ]}
        id={id + "tree"}
      />
      <g transform="translate(106 75) scale(.72)">
        <Cabin />
      </g>
      <path
        d="M0 161l78-12 47 17 48 5 34 7 51 10H0Zm640-6-78 3-65 12-18 5-44 2-11-3-35 3-56 2-16 3 51 1 19 4 99-2 46 3H640Z"
        fill={dark}
      />
      <path
        d="M31 165l48-7 41 9 26 1 34 9 41 3 33 7H65m256-6 43-3 42-4 42 2 32-1 34-10 22-1 8-5 62-5M91 193h119m14 0h19m121 12h70m42-15h104m-323 24h48m9-4h52m-57 9h20"
        stroke={shade}
        strokeWidth="1.4"
      />
      <path d="M190 188h27m135-5h31m19 5h18m5 7h27m-175 5h46m-4 5h14" stroke={ink} strokeWidth="1.2" />
      <g stroke={lit} strokeWidth="1.4" strokeLinecap="round" fill="none">
        <path d="M248 154q5-1 8 3 3-6 10-7m8 2q4 0 6 3l6-5m-51 9 4 2 5-3" />
      </g>
    </g>
  );
};
