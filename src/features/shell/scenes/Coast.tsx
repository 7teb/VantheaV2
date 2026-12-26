import type { SceneProps } from "./scene-types.ts";
import { base, dark, forest, low, shade, mid, ink, lit, white, random, stars, Ripples, Mark } from "./primitives.tsx";

export const Coast = ({ id }: SceneProps) => {
  const url = (s: string) => "url(#" + id + s + ")";
  const spray = random(4096);
  const cliff =
    "M348 180l28-10 15-3 9-10 11 1 11-11 13-2 8-11 16-1 6-7 12-1 6-7 24 2 11-2 20 3 12 6 13-4 18 2 14 9 23 1 22 9v35Z";
  const head = "M0 113l25-9 12 1 8-4 21 3 8-5 16 6 13 1 20 12 7-3 17 10 14-1 15 7 11-3 17 5 15 1 3 5 24 6H0Z";
  return (
    <g strokeLinejoin="round" strokeLinecap="round">
      <defs>
        <linearGradient id={id + "sweep"} x1="0%" x2="100%">
          <stop stopColor={ink} stopOpacity="0" />
          <stop offset=".48" stopColor={ink} stopOpacity=".09" />
          <stop offset=".82" stopColor={lit} stopOpacity=".24" />
          <stop offset="1" stopColor={white} stopOpacity=".9" />
        </linearGradient>
        <linearGradient id={id + "surf"} x2="0" y2="100%">
          <stop stopColor={low} />
          <stop offset=".4" stopColor={forest} />
          <stop offset="1" stopColor={base} />
        </linearGradient>
        <linearGradient id={id + "wall"}>
          <stop stopColor={white} />
          <stop offset=".27" stopColor={lit} />
          <stop offset=".48" stopColor={mid} />
          <stop offset=".5" stopColor={shade} />
          <stop offset="1" stopColor={low} />
        </linearGradient>
        <g id={id + "gull"}>
          <path d="M-12 -3Q-6 -4 0 0Q5 -6 13 -6Q5 -4 0 3Q-4 -1 -12 -3Z" fill={lit} />
        </g>
        <g id={id + "breaker"}>
          <path d="M-131 46Q-65 49 -24 13Q3 -7 25 3L40 19Q19 11 16 24Q7 49 103 47L143 68H-131Z" fill={url("surf")} />
          <path d="M-116 46Q-63 40 -27 13Q8 -13 32 6Q14 1 -11 23Q-56 54 -116 46Z" fill={shade} />
          <path
            d="M-118 47Q-68 44 -26 18Q7 -9 28 5M-87 49Q-39 44 -12 23Q7 4 25 9M-81 53Q-48 54 -8 26Q3 16 12 14M-50 51Q-23 49 -4 29L6 21M-37 52Q-16 46 -2 32M-6 39Q-2 37 2 31M3 42Q-3 47 -22 52"
            stroke={mid}
            strokeWidth="1.15"
          />
          <path
            d="M-66 44Q-48 39 -33 28M-30 26L-21 20M-55 48Q-39 44 -24 34M-10 40Q-2 32 4 24M10 15Q19 9 26 12M-80 42L-64 39"
            stroke={ink}
            strokeWidth="1.4"
          />
          <path
            d="M-68 36Q-47 31 -33 17L-33 20L-22 8L-20 11L-11 4Q-4 -2 0 1Q4 -6 11 -3Q17 -7 21 -3Q27 -4 31 1Q37 2 37 8L43 13L38 12L43 23Q37 16 33 17L31 12L29 16Q20 9 15 20Q11 15 5 26Q7 18 15 12Q8 11 0 17L4 10Q-4 11 -13 19L-12 14Q-21 21 -32 23L-41 29L-39 25Z"
            fill={lit}
          />
          <path d="M-19 11L-9 5L-6 6Q-1 0 6 1Q21 -6 30 3L19 1L12 5L8 4L-2 8L0 5Z" fill={white} />
          <path d="M-6 22Q14 3 22 8L19 6L26 7L32 10L32 7L39 13Q37 9 30 4" stroke={mid} strokeWidth="1.2" />
          <path
            d="M28 34Q47 27 53 37Q64 33 72 41L84 42L92 48L77 46L61 43L68 47L49 45L61 51Q35 48 23 39L33 41L17 32Q28 37 37 37Z"
            fill={mid}
          />
          <path
            d="M15 22Q10 47 80 54M11 25Q3 54 89 58M7 29Q3 53 57 60M4 35Q0 50 31 58M-4 46Q0 57 19 60M-16 54Q-7 51 3 41"
            stroke={shade}
            strokeWidth="1.3"
          />
          <path
            d="M17 25Q17 32 26 36M14 37Q20 49 54 53M30 50L40 53M39 36Q53 32 59 39L65 38L74 43M76 45L95 49"
            stroke={lit}
            strokeWidth="1.2"
          />
          <g fill={lit}>
            {Array.from({ length: 34 }, (_, i) => {
              const t = spray() * Math.PI;
              return (
                <circle
                  key={i}
                  cx={15 + (26 + spray() * 16) * Math.cos(t)}
                  cy={17 - (20 + spray() * 16) * Math.sin(t)}
                  r={0.45 + spray() * 1.25}
                />
              );
            })}
          </g>
        </g>
      </defs>
      <ellipse cx="311" cy="127" rx="290" ry="115" fill={url("aura")} opacity=".52" />
      <g fill={ink} opacity=".68">
        {stars}
      </g>
      <g>
        <circle cx="176" cy="42" r="44" fill={url("aura")} />
        <path d="M186 29A16 16 0 1 0 189 52A15 15 0 0 1 186 29Z" fill={url("sun")} />
        <path d="M131 55h37m-13 4h35m-47 0h5" stroke={shade} />
      </g>
      <use href={"#" + id + "star"} transform="translate(224 28) scale(.8)" />
      <use href={"#" + id + "star"} transform="translate(431 40) scale(.6)" />
      <use href={"#" + id + "star"} transform="translate(105 69) scale(.8)" />
      <g>
        <use href={"#" + id + "gull"} transform="translate(294 49) rotate(8) scale(.99)" />
        <use href={"#" + id + "gull"} transform="translate(322 33) rotate(-12) scale(.74)" />
        <use href={"#" + id + "gull"} transform="translate(342 46) rotate(9) scale(.56)" />
        <use href={"#" + id + "gull"} transform="translate(273 37) scale(.45)" />
        <use href={"#" + id + "gull"} transform="translate(555 75) rotate(9) scale(.67)" />
        <use href={"#" + id + "gull"} transform="translate(575 63) rotate(-12) scale(.46)" />
      </g>
      <path
        d="M65 143l86-27 21 4 13-8 39 15 15-4 28 8 16-2 32 10 18-3 15 2 12-8 11 3 21-15 33 4 12-8 53-7 20 3 43-12 66 44Z"
        fill={forest}
        stroke={low}
      />
      <Mark id={id} x={106} y={68} w={380} />
      <path d="M515 45L53 79L53 173L515 52Z" fill={url("sweep")} />
      <path className="scene-beam" d="M516 46L134 91L134 125L516 51Z" fill={url("sweep")} />
      <path d="M523 47l113-21v26l-113-2Z" fill={url("tail")} opacity=".38" />
      <path d={head} fill={low} />
      <path d={head} fill={url("reverse")} />
      <path d="M21 112l36-5 22 7 11-2 31 17 21 1 10 4 24 2 20 8H10Z" fill={forest} stroke={shade} />
      <path d="M36 143h591v55H36z" fill={url("surf")} />
      <path
        d="M0 143h624M171 140h99m12 0h48m15-3h47m-159-5h51m8 0h24m-59 4h16m112-6h43"
        stroke={mid}
        strokeWidth="1.2"
      />
      <g fill={mid}>
        <Ripples x={315} n={54} span={385} top={146} depth={29} seed={27} />
      </g>
      <g fill={lit} className="scene-water">
        <Ripples x={266} n={18} span={77} top={145} depth={21} seed={99} />
      </g>
      <g transform="translate(325 165)">
        <path d="M-20 -6Q-5 -3 19 -6L13 0H-15Z" fill={dark} stroke={ink} />
        <path d="M0 -5V-39L-16 -7M1 -37L16 -7" stroke={lit} strokeWidth="1.1" />
        <path d="M-2 -34Q-15 -28 -15 -10L-2 -9ZM2 -31Q13 -21 14 -9L2 -12Z" fill={lit} />
        <path d="M-3 -32Q-9 -24 -8 -11L-3 -10ZM3 -27L13 -12L3 -14Z" fill={mid} />
        <path d="M0 -40l-10 3 10 1Z" fill={ink} />
        <path d="M-29 1h53m-40 3h16m5 0h8m-21 4h12" stroke={lit} />
      </g>
      <g>
        <circle cx="516" cy="49" r="56" fill={url("aura")} />
        <path d="M507 60L497 126H535L525 60Z" fill={url("wall")} stroke={ink} strokeWidth="1.4" />
        <path
          d="M505 73Q516 75 527 73L529 86Q516 88 503 86ZM501 99Q516 101 531 99L533 112Q516 114 499 112Z"
          fill={dark}
        />
        <path d="M505 73L503 86L509 87L511 74ZM501 99L499 112L506 113L508 100Z" fill={shade} />
        <path d="M514 77h4v7h-4Zm0 26h4v7h-4Z" fill={white} className="scene-beam" />
        <path d="M514 90h4v6h-4Zm-1 34v-6a3 3 0 0 1 6 0v6Z" fill={dark} />
        <path d="M504 63L499 56H533L528 63Z" fill={dark} stroke={ink} />
        <path d="M506 56V40H526V56Z" fill={lit} stroke={white} strokeWidth="1.6" />
        <path d="M510 42v14m12-14v14m-23-6v7m34-7v7m-34-4h34" stroke={low} strokeWidth="1.6" />
        <path d="M499 56v-7h6m22 0h6v7m-37 1h40" stroke={lit} strokeWidth="1.6" />
        <path d="M503 40L516 29L529 40Z" fill={dark} stroke={lit} strokeWidth="1.5" />
        <path d="M504 40l12-11-3 11Z" fill={ink} />
        <path d="M516 29V17" stroke={ink} strokeWidth="1.6" />
        <path d="M515 18L500 21L515 24Z" fill={ink} />
        <circle cx="516" cy="49" r="5" fill={white} />
        <path className="scene-beam" d="M516 37l2 9 19 3-19 2-2 11-2-11-21-2 21-3Z" fill={white} />
        <path d="M535 122V108L545 99L556 110V127Z" fill={dark} stroke={mid} />
        <path d="M532 110L545 98L557 109" stroke={lit} strokeWidth="2.1" />
        <path d="M541 112h7v7h-7Z" fill={lit} />
        <path d="M544 112v7m-3-4h7" stroke={dark} />
        <path stroke={mid} strokeWidth="1.6" d="M446 134v-9l43-15h10m-43 12v9m11-13v8m10-11v8m10-13v11" />
      </g>
      <path d={cliff} fill={dark} stroke={ink} strokeWidth="1.6" />
      <path d={cliff} fill={url("hatch")} opacity=".5" />
      <path
        d="M415 178l28-44 16-1 6-7 12-1-18 17 9-5-15 25 6-3-15 17ZM471 164l16-40 20-4-23 18 9-4-14 17 7-3ZM511 151l7-33 20 3-15 7 5 1ZM521 179l29-52 13-4-16 20 14-8-28 31 6-2Z"
        fill={shade}
      />
      <path
        d="M384 179l22-18-1 5 17-11-22 22ZM445 172l24-26-8 20 13-6-4 10 19-30-10 33 11-5-7 9ZM512 178l18-29-4 15 27-21-18 26 47-42-10 28 20-16 7 6 28-4 11 8v29Z"
        fill={forest}
      />
      <path
        d="M414 153l8-6 13-2 8-11 16-1 6-7 12-1 6-7 24 2 11-2 20 3 12 6 13-4 18 2M416 167l18-19m8-11-12 21m33-28-17 18m46-24-11 11m36-15-5 22m47-16-18 18m-70 3-11 12"
        stroke={lit}
        strokeWidth="1.25"
      />
      <use href={"#" + id + "breaker"} transform="translate(440 152) scale(-.61 .58)" />
      <use href={"#" + id + "breaker"} transform="translate(184 134) scale(1.02 .96)" />
      <path
        d="M0 158l35-6 18-14 10 3 17-8 11 7 9 15 15 3 11 13 16 1 18 7 11 9H0Z"
        fill={dark}
        stroke={mid}
        strokeWidth="1.6"
      />
      <path d="M18 167l34-29 11 3-18 12 36-20 12 18-12-9-21 16 4-7-28 16Zm75 4 11-12 10 1 12 13-18-7Z" fill={shade} />
      <path d="M78 135l10 3 9 15m-4 1 14 4 7-1 13 15 14 1" stroke={lit} />
      <path
        d="M0 188Q102 179 143 185T243 183Q260 179 272 182Q340 192 381 179Q427 163 465 175Q514 187 575 176L640 178V206H0Z"
        fill={base}
      />
      <path
        d="M24 186Q115 182 161 188T248 184Q261 177 280 183Q329 195 376 181Q417 164 464 175Q506 188 577 176M139 191Q203 205 255 186M272 185Q316 202 379 185Q411 173 446 177M456 180Q506 196 561 182"
        stroke={mid}
        strokeWidth="1.4"
      />
      <path d="M56 178l41 2 7-4 6 3 5-2 7 3 19 1-19 4-41-1Zm232 12q38 8 81-2l-8 4 41-9-12 6-34 7-31 2Z" fill={shade} />
      <path
        d="M149 188l19-1 8 3 16-1 6 2 14-3m48-5 9-2 5 2 8-1 23 5m73-8 15-5 4-4 7 2 6-3 8 2 12-1 20 3m39 8 22-1 9 3 10-2m-318 14 20-3 8-4 7 2 11-4"
        stroke={lit}
        strokeWidth="1.8"
      />
      <g className="scene-water" stroke={mid} strokeWidth="1.4">
        <path d="M102 193h28m5 2h13m-33 4h52m9 0h40m28-3q32-8 67 2m-145 5h51m12 0h29m34-3h17m21 2q23 3 69-9m4 0h21m9-7h34m10 3h39m-94 9h56m-148 6h45m-29 4h63m-177-1h78m6 0h7m14 5h28m-65 3h43m9 6h20" />
        <path d="M181 199h19m51-3h26m39 5h25m12-2h16m67-13h12m-167 21h23m20 5h12" stroke={lit} />
      </g>
    </g>
  );
};
