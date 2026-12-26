import type { SceneProps } from "./scene-types.ts";
import { base, dark, forest, low, shade, mid, ink, lit, white, random, stars, Mark } from "./primitives.tsx";

export const Tokyo = ({ id }: SceneProps) => {
  const paint = (key: string) => "url(#" + id + key + ")";
  const rand = random(9201);
  function blocks(spec: number[][], far = false) {
    const lights = ["", "", "", ""];
    let concrete = "",
      glass = "",
      edges = "",
      spires = "";
    spec.forEach(([x, y, w, style = 0], i) => {
      const side = Math.max(2, Math.round(w * 0.28));
      const face = x < 310 ? x + side : x;
      const end = face + w - side;
      const roof = i % 3 === 0 ? 2 : 4;
      concrete += "M" + x + " 178V" + y + "h" + w + "V178Z";
      glass += "M" + face + " 178V" + y + "H" + end + "V178Z";
      if (i % 3 !== 1) concrete += "M" + (x + 3) + " " + y + "v-" + roof + "h" + Math.max(3, w - 7) + "v" + roof + "Z";
      edges += "M" + x + " " + y + "h" + w + "M" + (x < 310 ? end : face) + " " + y + "v" + Math.round((178 - y) * 0.7);
      if (i % 4 === 0) spires += "M" + (x + 4) + " " + (y - roof) + "v-" + (4 + (i % 8));
      for (let r = y + 3; r < 175; r += far ? 4 : 5) {
        if (style === 1) {
          if (rand() > 0.15) lights[rand() > 0.8 ? 2 : 0] += "M" + (face + 1) + " " + r + "h" + (end - face - 2);
        } else {
          for (let c = face + 1; c < end - 2; c += 4) {
            const l = rand();
            if (l > 0.45)
              lights[l > 0.965 ? 3 : l > 0.855 ? 2 : l > 0.66 ? 1 : 0] +=
                "M" + c + " " + r + "h" + (rand() > 0.8 ? 2.45 : 1.55);
          }
        }
      }
      if (style === 2) lights[2] += "M" + (face + 1) + " " + (y + 2) + "v" + (175 - y);
    });
    return (
      <g>
        <path d={concrete} fill={far ? low : base} />
        <path d={glass} fill={far ? forest : dark} />
        <path d={spires + edges} stroke={far ? shade : mid} strokeWidth={far ? 0.8 : 1.1} />
        <g opacity={far ? 0.7 : 1}>
          {lights.map((d, i) => (
            <path key={i} d={d} stroke={[shade, mid, ink, white][i]} strokeWidth={far ? 1 : 1.45} />
          ))}
        </g>
      </g>
    );
  }
  const distant: number[][] = [];
  for (let x = 14; x < 620; ) {
    const w = 8 + Math.round(rand() * 11);
    const y = 128 + Math.round(rand() * 18) - Math.round(Math.abs(x - 320) * 0.105);
    distant.push([x, y, w]);
    x += w + 1;
  }
  const back = blocks(distant, true);
  const front = blocks([
    [6, 151, 28],
    [35, 132, 15],
    [52, 100, 19, 1],
    [72, 120, 14],
    [109, 141, 12],
    [122, 115, 17, 2],
    [140, 127, 11],
    [156, 123, 24, 1],
    [181, 137, 19],
    [202, 117, 13],
    [219, 137, 19],
    [242, 130, 16],
    [259, 120, 14, 1],
    [275, 127, 18],
    [294, 144, 14],
    [309, 132, 20],
    [331, 137, 28],
    [361, 122, 16, 2],
    [378, 126, 11],
    [391, 136, 18],
    [412, 119, 15],
    [428, 128, 20, 1],
    [451, 139, 17],
    [470, 127, 13],
    [485, 114, 15, 2],
    [501, 124, 10],
    [514, 95, 13],
    [528, 79, 21, 1],
    [551, 97, 15],
    [568, 113, 19, 2],
    [589, 130, 16],
    [607, 145, 27],
  ]);
  const quay = blocks([
    [10, 163, 39, 1],
    [51, 148, 34],
    [87, 156, 18],
    [106, 150, 23, 1],
    [131, 160, 20],
    [473, 152, 29],
    [504, 144, 24, 1],
    [530, 152, 18],
    [550, 137, 22],
    [574, 157, 31, 1],
    [606, 152, 24],
  ]);
  const span = "M97 161Q166 154 219 112Q319 193 419 112Q472 154 541 161";
  let stays = "";
  for (let x = 107; x < 540; x += 8) {
    const d = Math.min(Math.abs(x - 219), Math.abs(x - 419));
    const y = x > 219 && x < 419 ? 112 + 0.81 * d * (1 - d / 200) : 112 + 0.66 * d - 0.00215 * d * d;
    stays += "M" + x + " " + y.toFixed(1) + "V161";
  }
  const wake = ["", "", "", ""];
  for (const [x, h, w] of [
    [58, 10, 40],
    [96, 28, 30],
    [142, 15, 37],
    [180, 22, 44],
    [219, 36, 21],
    [268, 20, 39],
    [313, 45, 57],
    [360, 30, 31],
    [419, 39, 22],
    [460, 22, 39],
    [492, 18, 24],
    [534, 30, 32],
    [575, 15, 33],
  ]) {
    for (let i = 0; i < h; i++) {
      const y = 182 + Math.round(rand() * h);
      const n = rand() * (1 - (0.5 * (y - 182)) / h);
      const k = n > 0.82 ? 3 : n > 0.59 ? 2 : n > 0.32 ? 1 : 0;
      wake[k] += "M" + Math.round(x + w * (rand() - 0.6)) + " " + y + "h" + (2 + Math.round(rand() * w * 0.45));
    }
  }
  return (
    <g>
      <defs>
        <linearGradient id={id + "cityMoon"} x2="0" y2="1">
          <stop stopColor={white} />
          <stop offset="1" stopColor={ink} stopOpacity=".35" />
        </linearGradient>
      </defs>
      <ellipse cx="314" cy="128" rx="291" ry="113" fill={paint("aura")} opacity=".76" />
      <g fill={lit}>{stars}</g>
      <g className="scene-beam">
        {[
          [176, 41, 0.75],
          [269, 28, 0.53],
          [417, 45, 0.65],
          [511, 58, 0.69],
          [153, 90, 0.5],
        ].map(([x, y, k]) => (
          <use key={x} href={"#" + id + "star"} transform={"translate(" + x + " " + y + ") scale(" + k + ")"} />
        ))}
      </g>
      <g transform="translate(402 35) scale(.34)">
        <ellipse cx="0" cy="0" rx="110" ry="90" fill={paint("aura")} />
        <circle r="49" fill={paint("cityMoon")} />
        <path
          d="M-58 -6h31m-11 5h24M21 -18h35M32 -14h25M7 9h60m-126 11h81m-76 6h50M11 33h47"
          stroke={dark}
          strokeWidth="2"
        />
      </g>
      <g opacity=".8" stroke={shade} strokeLinecap="round">
        <path d="M92 76h72m-36 -5h72m201 2h45m-26 5h92M243 48h29m-12-3h30M54 91h28M456 86h90" />
      </g>
      <g opacity="0.32">
        <path d="M81 148L208 119 262 100 302 74 317 74 339 90 366 102 449 129 555 153Z" fill={forest} stroke={shade} />
        <path
          d="M212 118L262 100 302 74 317 74 339 90 366 102 333 92 340 99 323 91 318 99 310 83 293 98 296 88 269 105 273 97Z"
          fill={mid}
        />
        <path d="M273 94L302 74 317 74 340 91 318 80 310 84 310 78 301 78Z" fill={lit} />
      </g>
      {back}
      <Mark id={id} x={112} y={57} w={416} />
      {front}
      <g stroke={mid} strokeWidth="1.3">
        <path d="M529 78V67h5V57h9V67h4V78Z" fill={forest} />
        <path d="M538 57V34m-3 31h7m-12 8h16M516 94V84m7 11V77M554 96V88h8v8" />
        <path stroke={lit} d="M529 79h18m-15-9h13M485 118h14" />
      </g>
      <g transform="translate(97 0)" strokeLinejoin="round">
        <path
          d="M-24 172Q-5 138-3 92L-1 63H1L3 92Q5 138 24 172H13Q0 141-13 172Z"
          fill={dark}
          stroke={ink}
          strokeWidth="2"
        />
        <path d="M0 65V29M-2 64h4M-2 58h4M-3 51h6M-3 43h6" stroke={lit} strokeWidth="1.5" />
        <path
          d="M-3 91l7 10-10 11 14 12-19 13 27 16m-13-62-7 10 10 11-14 12 19 13-27 16M-7 123H7m-18 14h22m-26 13h30"
          stroke={ink}
          strokeWidth="1.2"
        />
        <path d="M-9 104H9L7 112H-7ZM-5 74H5V80H-5Z" fill={forest} stroke={lit} strokeWidth="1.55" />
        <path d="M-7 107H7M-4 77H4" stroke={white} strokeWidth="1.9" strokeDasharray="2 1" />
        <path d="M-3 94L-1 65M-7 113L-12 139M6 113L9 128M11 138L16 153" stroke={white} strokeWidth="1.5" />
      </g>
      <g className="scene-beam" fill={white}>
        {[
          [97, 29],
          [538, 34],
          [486, 112],
          [216, 109],
          [422, 109],
          [210, 113],
          [524, 76],
        ].map(([x, y]) => (
          <g key={x}>
            <circle cx={x} cy={y} r="9" fill={paint("aura")} />
            <circle cx={x} cy={y} r="1.55" />
          </g>
        ))}
      </g>
      <path d="M0 172H640V184H0Z" fill={dark} />
      <path d="M0 174H640" stroke={mid} strokeWidth="1.5" strokeDasharray="3 2 7 4 5 1" />
      <path d={stays} stroke={mid} strokeWidth=".84" />
      <path d={span} stroke={dark} strokeWidth="4" />
      <path d={span} stroke={ink} strokeWidth="1.5" />
      <path d={span} stroke={white} strokeWidth="2" strokeDasharray="1 5" />
      {[219, 419].map((x) => (
        <g key={x} transform={"translate(" + x + " 0)"}>
          <path
            d="M-7 177L-4 111H4L7 177H3L2 131H-2L-3 177ZM-2 115V126H2V115Z"
            fillRule="evenodd"
            fill={low}
            stroke={lit}
            strokeWidth="1.45"
          />
          <path d="M-9 181V175H9V181" stroke={ink} fill={base} />
        </g>
      ))}
      <path d="M92 161H543V166H92Z" fill={base} stroke={shade} />
      <path d="M96 161h445" stroke={white} strokeWidth="1.6" />
      <path d="M107 164h431" stroke={ink} strokeWidth="1.6" strokeDasharray="4 2 8 3 2 5" />
      {quay}
      <path d="M0 179H640" stroke={ink} strokeWidth="1.6" />
      <path
        d="M0 182H640M51 187h44m29 7h66m14-8h103m31 0h86m46 4h73m9-4h39m-373 19h65m40 8h51m32-14h71m-199 22h45"
        stroke={low}
      />
      <g strokeLinecap="round">
        {wake.map((d, i) => (
          <path
            key={i}
            d={d}
            stroke={[low, shade, mid, lit][i]}
            strokeWidth={i === 3 ? 1.6 : 1.1}
            className={i === 2 ? "scene-water" : undefined}
          />
        ))}
        <path
          d="M87 184h29m-24 7h12m103-7h27m-21 7h16m179-5h18m-9 9h9m98-10h31m-23 5h11m-252 26h34m-25 11h14"
          stroke={ink}
          strokeWidth="1.4"
        />
      </g>
    </g>
  );
};
