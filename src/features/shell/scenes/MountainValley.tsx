import type { SceneProps } from "./scene-types.ts";
import { base, dark, low, shade, mid, ink, lit, stars, Ripples, Stand, Mark } from "./primitives.tsx";
import { Cabin, Ranges, Observatory, bank_right, bank_left } from "./MountainDetails.tsx";

const bank_middle = [
  [326, 146, 20],
  [339, 146, 34],
  [349, 146, 26],
  [358, 144, 47],
  [368, 143, 27],
];
const ridge_light = [
  [120, 140, 68],
  [147, 140, 42],
  [156, 141, 56],
  [182, 144, 40],
  [207, 144, 28],
  [223, 144, 33],
  [231, 144, 21],
  [239, 144, 22],
  [250, 146, 12],
  [257, 144, 12],
  [267, 145, 9],
  [317, 145, 8],
  [327, 145, 13],
  [351, 144, 31],
  [365, 144, 19],
  [382, 144, 38],
  [401, 142, 41],
  [461, 140, 39],
  [470, 139, 70],
  [493, 141, 56],
  [510, 141, 48],
];

export const MountainValley = ({ id, variant }: SceneProps & { variant: "cabin" | "alpine" | "observatory" }) => {
  const high = variant === "alpine";
  const night = variant === "observatory";
  const sx = high ? 322 : 296;
  const url = (s: string) => "url(#" + id + s + ")";
  return (
    <>
      <defs>
        <clipPath id={id + "disk"}>
          <circle cx={sx} cy="91" r={high ? 63 : 60} />
        </clipPath>
      </defs>
      <g transform="translate(0 39)">
        <ellipse cx={sx} cy="93" rx="162" ry="94" fill={url("aura")} />
        <g fill={lit}>{stars}</g>
        <g className="scene-beam">
          {[
            [103, 61, 0.64],
            [156, 40, 1.04],
            [196, 25, 0.54],
            [235, 48, 0.66],
            [357, 26, 0.84],
            [432, 31, 0.65],
            [482, 51, 0.88],
            [528, 46, 0.65],
            [568, 62, 0.42],
          ].map(([x, y, s]) => (
            <use key={x} href={"#" + id + "star"} transform={"translate(" + x + " " + y + ") scale(" + s + ")"} />
          ))}
        </g>
        <g opacity="0.3" transform="translate(0 -32)">
          {night ? (
            <g>
              <path d="M305 29a42 42 0 1 0 28 66A44 44 0 0 1 305 29Z" fill={url("sun")} />
              <path d="M312 68L390 16" stroke={url("tail")} strokeWidth="1.5" />
              <use href={"#" + id + "star"} x="312" y="68" />
              <path
                opacity=".6"
                stroke={mid}
                d="M158 40l39-15 38 23 10-23m196 4 41 22 46-5 40 16"
                strokeDasharray="2 3"
              />
            </g>
          ) : (
            <g>
              <circle cx={sx} cy="91" r={high ? 63 : 60} fill={url("sun")} />
              <g clipPath={url("disk")} fill={dark}>
                {[
                  [-72, 68, 35, 1.8],
                  [-72, 73, 55, 2],
                  [36, 61, 34, 1.6],
                  [48, 65, 21, 1],
                  [-72, 85, 40, 2],
                  [9, 81, 62, 2],
                  [-68, 92, 84, 2],
                  [44, 92, 31, 2],
                  [-42, 100, 110, 2.4],
                  [-76, 107, 53, 2.6],
                  [-26, 113, 107, 3],
                  [-68, 119, 124, 3],
                  [-72, 125, 155, 4],
                  [-72, 132, 155, 5],
                ].map(([dx, y, w, h], i) => (
                  <rect key={i} x={sx + dx} y={y} width={w} height={h} />
                ))}
              </g>
              <g stroke={lit} strokeLinecap="round" opacity=".8">
                <path d={"M" + (sx - 96) + " 73h25m-11-5h18m143-7h34m-39 4h20m-11 17h17"} />
              </g>
            </g>
          )}
        </g>
        <Mark x={115} y={high ? -9 : 1} w={410} id={id} />
        <g transform="translate(0 13) scale(1 .91)">
          <Ranges id={id} high={high} />
        </g>
        <Stand trees={ridge_light} id={id + "back"} />
        <path d="M0 146H640" stroke={ink} strokeWidth="2" />
        <path d="M0 148H640V168H0Z" fill={dark} />
        <path d="M196 147h200l-30 5-29 1-22 8-37 1-27-5Z" fill={low} />
        <g fill={shade}>
          <Ripples x={315} n={66} span={397} top={149} depth={22} seed={85} />
        </g>
        <g className="scene-water" fill={ink}>
          <Ripples x={sx} n={27} span={97} top={148} depth={17} seed={365} />
          <Ripples x={sx - 4} n={15} span={58} top={166} depth={11} seed={366} />
        </g>
        <g stroke={lit} strokeLinecap="round">
          <path d={"M" + (sx - 40) + " 149h72m-58 5h34m4 0h8m-44 5h23m-12 7h15m-4 7h12"} strokeWidth="1.45" />
        </g>
        <Stand trees={bank_left} id={id + "tree"} />
        <Stand trees={bank_right} id={id + "tree"} right />
        {high ? (
          <Stand
            trees={[
              [395, 142, 27],
              [406, 142, 40],
              [417, 142, 32],
              [432, 142, 60],
              [445, 142, 46],
              [456, 142, 31],
              [469, 142, 40],
            ]}
            id={id + "tree"}
            right
          />
        ) : (
          <>
            <Stand trees={bank_middle} id={id + "tree"} right />
            {night ? <Observatory /> : <Cabin />}
          </>
        )}
        <path d="M0 139l51-4 9 4 31-4 28 1 4-3 27 1 29 5 6-1 14 4 16 1 10 3 22 2 9 3H0Z" fill={dark} />
        <path
          d="M0 144l58-4 21 2 30-2 15-3 22 2 11-1 33 6 23 1 16 4 22 2H0M317 150l26-4 18-6 31 1 18 5 30-8 42 1 7-4 27-2 18 4 15-1 19 5 72-1v11H317Z"
          fill={base}
          stroke={mid}
          strokeWidth="1.25"
          strokeLinejoin="round"
        />
        <path
          d="M15 151h231m110 0h270m-518 4h70m10 0h27m-6 4h8m-54 4h34m172-7h27m29-2h74m-45 5h78m-199 28h20m-36-5h54m12-8h14m-101 0h25"
          stroke={shade}
          strokeLinecap="round"
          strokeWidth="1.3"
        />
        <g fill={mid}>
          <Ripples x={203} n={16} span={132} top={154} depth={15} seed={30} />
          <Ripples x={434} n={15} span={142} top={151} depth={19} seed={64} />
        </g>
        {!high && (
          <g className="scene-water" style={{ animationDelay: "-3.6s" }} stroke={ink} strokeWidth="1.4">
            <path d="M379 154h12m4 0h8m10 0h19m-48 5h13m6 3h7m3-4h13m-4 6h-9m-17 4h11m30-13h8" />
          </g>
        )}
        <path d="M63 128l12-1 9-3 8 2 3-2 12 4m71 11 9-3 11 4m256 0 7-3h9l5 4m57-10 3-3 9 1 9-4" stroke={mid} />
        <path d="M132 45l5 3 6-2m-19 7 4 2 5-1m78-21 5 2 6-3" stroke={lit} strokeWidth="1.5" />
      </g>
    </>
  );
};

export const LakeCabin = (props: SceneProps) => {
  return <MountainValley {...props} variant="cabin" />;
};

export const Peaks = (props: SceneProps) => {
  return <MountainValley {...props} variant="alpine" />;
};

export const Stargazing = (props: SceneProps) => {
  return <MountainValley {...props} variant="observatory" />;
};
