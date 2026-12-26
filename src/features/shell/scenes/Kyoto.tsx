import type { SceneProps } from "./scene-types.ts";
import { dark, forest, low, shade, mid, ink, lit, white, random, stars, Ripples, Stand, Mark } from "./primitives.tsx";

export const Kyoto = ({ id }: SceneProps) => {
  const ref = (s: string) => "url(#" + id + s + ")";
  const rnd = random(1881);
  const fuji = "M109 182Q213 166 271 143L302 128 322 114 330 115 338 113 348 116 354 114 367 125Q403 153 543 182Z";
  const ridge =
    "M0 173L93 127 129 136 150 126 186 134 196 132 219 141 259 144 288 160 374 161 417 140 430 142 462 127 473 129 488 118 501 126 540 102 640 164V182H0Z";
  return (
    <g strokeLinejoin="round" strokeLinecap="round">
      <defs>
        <clipPath id={id + "kSun"}>
          <circle cx="529" cy="79" r="55" />
        </clipPath>
        <linearGradient id={id + "kAir"} x2="0" y2="100%">
          <stop stopColor={shade} stopOpacity="0" />
          <stop offset="1" stopColor={ink} stopOpacity=".75" />
        </linearGradient>
        <path
          id={id + "petal"}
          d="M0 -1Q-5 -2 -3 -5L-1 -4Q2 -6 1 -2Q4 -6 5 -3Q7 -1 2 0Q7 1 4 3Q3 6 1 2Q2 6 -1 5Q-4 6 -2 1Q-5 4 -6 1Q-6 -2 0 -1Z"
        />
        <g id={id + "tier"}>
          <path fill={forest} stroke={shade} d="M-25 -5H25V18H-25Z" />
          <path className="scene-beam" fill={lit} d="M-18 4h6v7h-6ZM-8 4h5v7h-5ZM3 4h5v7H3ZM12 4h6v7h-6Z" />
          <path stroke={dark} strokeWidth="1.4" d="M-19 7H19M-15 4v7M15 4v7" />
          <path stroke={ink} d="M-30 10H30M-30 13H30M-20 1v12M-10 1v12M0 1v12M10 1v12M20 1v12M-29 9v4M29 9v4" />
          <path
            fill={dark}
            stroke={ink}
            strokeWidth="1.4"
            d="M0 -19Q-26 -2 -49 -8L-43 -2Q0 5 43 -2L49 -8Q26 -2 0 -19Z"
          />
          <path
            d="M0 -18Q-26 -2 -49 -8L-43 -5Q-19 -5 -8 -11L-12 -7 -2 -13 1 -10 3 -14Q25 -2 48 -8Q24 -2 0 -18Z"
            fill={lit}
          />
          <path
            stroke={shade}
            strokeWidth="1.6"
            d="M-34 -2L-28 -5M-26 -1L-19 -7M-17 0L-10 -9M-9 0L-4 -9M0 0V-8M9 0L4 -9M17 0L10 -9M26 -1L19 -7M34 -2L28 -5"
          />
        </g>
      </defs>
      <ellipse cx="517" cy="88" rx="120" ry="89" fill={ref("aura")} />
      <g fill={ink} opacity=".7">
        {stars}
      </g>
      <circle cx="529" cy="79" r="55" fill={ref("sun")} />
      <g clipPath={ref("kSun")} stroke={dark} strokeWidth="2">
        <path d="M467 51h36m-20 5h31m38-16h28m-32 4h49m-32 22h23M471 91h39m47 2h48M460 98h43m-47 7h151m-138 7h123m-128 8h115" />
      </g>
      <path
        d="M358 52h53q6-8 14-4q12-14 25 0h44m-79 9h43m-22 4h37m92 3h47m-26 5h10M178 68h56q7-10 16-5q12-14 26 0h54m-97 9h48"
        stroke={shade}
      />
      <g fill={lit}>
        <path d="M267 42q11-5 20 1q7-10 19-9q-10 2-18 13q-9-6-21-5ZM306 27q7-2 12 1q4-6 14-5q-9 2-14 8q-5-4-12-4ZM237 54q6-4 12-1q6-6 12-5q-7 3-11 8q-7-3-13-2Z" />
      </g>
      <g className="scene-beam">
        <use href={"#" + id + "star"} x="226" y="33" />
        <use href={"#" + id + "star"} x="396" y="30" />
      </g>
      <path d={ridge} fill={forest} stroke={shade} />
      <path d={ridge} fill={ref("stipple")} opacity=".5" />
      <path d="M101 90H574V182H101Z" fill={ref("kAir")} opacity=".65" />
      <Mark id={id} x={125} y={69} w={354} />
      <g>
        <path d={fuji} fill={low} />
        <path d={fuji} fill={ref("reverse")} />
        <path
          fill={shade}
          d="M346 115L362 132 365 138 386 151 373 145 380 155 434 180H283L304 161 323 147 304 159 330 132 332 137Z"
        />
        <path fill={mid} d="M342 116L364 138 370 148 383 159 364 148 354 135 360 150 394 180H351L335 149Z" />
        <path
          d="M240 155L302 128 322 114 330 115 338 113 348 116 354 114 367 125Q390 144 446 160L401 150 381 140 389 148 364 136 354 126 357 133 350 128 353 142 345 133 339 146 341 125 336 131 332 127 319 140 326 130 315 134 299 145 308 135 288 145 296 138Z"
          fill={ink}
        />
        <path
          d="M267 145L302 128 322 114 330 115 338 113 348 116 354 114 367 125 391 140 359 127 352 120 346 124 341 120 330 124 327 120 313 129 315 125 284 141Z"
          fill={white}
        />
        <path
          stroke={lit}
          d="M302 146L276 158 250 166M324 141L309 155M362 139L382 157 404 166M338 149L333 165M349 151L355 161"
          opacity=".8"
        />
      </g>
      <path d="M100 121H543V182H100Z" fill={ref("kAir")} />
      <path d="M133 146H256M217 150H274M269 157H310M355 159H414M377 154H491M298 163H378" stroke={lit} opacity=".65" />
      <path
        d="M22 124L68 108 90 125 126 123 172 139 190 139 219 154 244 156 276 168 320 178 347 176 414 151 433 154 481 136 534 143 589 112 639 134V182H0Z"
        fill={low}
        stroke={ink}
      />
      <Stand
        id={id + "tree"}
        trees={[
          [101, 151, 35],
          [114, 151, 37],
          [128, 149, 25],
          [144, 152, 23],
          [156, 152, 13],
          [171, 156, 22],
          [185, 160, 20],
          [194, 161, 13],
          [224, 169, 16],
          [238, 173, 10],
          [252, 174, 11],
          [260, 174, 10],
          [271, 177, 7],
        ]}
      />
      <Stand
        id={id + "tree"}
        right
        trees={[
          [383, 180, 13],
          [396, 177, 15],
          [403, 175, 25],
          [412, 170, 24],
          [426, 168, 16],
          [440, 169, 28],
          [456, 163, 25],
          [467, 164, 42],
          [478, 154, 31],
          [490, 158, 24],
          [579, 166, 43],
          [593, 171, 62],
          [608, 169, 45],
        ]}
      />
      <path
        d="M0 156L112 137 181 156 217 162 231 171 284 177 320 180 385 175 424 161 452 160 480 151 565 151 642 120V183H0Z"
        fill={forest}
      />
      <path d="M5 183H631M160 186H480" stroke={mid} strokeWidth="1.5" />
      <g fill={shade}>
        <Ripples x={332} n={60} span={411} top={186} depth={19} seed={90} />
      </g>
      <g fill={ink} className="scene-water">
        <Ripples x={335} n={25} span={147} top={185} depth={27} seed={44} />
        <Ripples x={324} n={7} span={67} top={211} depth={10} seed={503} />
      </g>
      <g transform="translate(532 0)">
        <path d="M0 26V67M-3 40H3M-4 44H4M-5 48H5M-6 52H6M-7 56H7" stroke={dark} strokeWidth="2.1" />
        <circle cx="0" cy="35" r="3" fill={dark} />
        {[0.62, 0.73, 0.84, 0.95, 1.06].map((s, i) => (
          <use key={i} href={"#" + id + "tier"} transform={"translate(0 " + (73 + i * 15) + ") scale(" + s + ")"} />
        ))}
        <path d="M-36 157H36M-39 160H39" stroke={ink} strokeWidth="2" />
      </g>
      <path
        d="M370 188L412 179 432 166 460 164 483 155 503 158 536 157 547 160 568 155 580 161 600 153 640 166V191L535 199 471 193 420 195Z"
        fill={dark}
        stroke={mid}
      />
      <path
        d="M402 182L432 166 460 164 483 155 500 158 477 160 458 171 444 169 426 176 435 169Z M538 157L547 160 568 155 551 165 541 165 522 177Z"
        fill={ink}
      />
      <path
        d="M404 190L430 178 454 173 435 190 468 176 482 164 510 162 495 169 476 192 511 178 533 168 516 194 548 175 562 173 557 192 592 168"
        stroke={shade}
        strokeWidth="2"
      />
      <path d="M500 159L480 173 476 185M445 179L456 176 469 167M541 179L532 189M558 165L575 159" stroke={mid} />
      <g transform="translate(286 189)">
        <path d="M-30 -6Q0 0 30 -7L23 0Q0 4 -24 0Z" fill={dark} stroke={lit} strokeWidth="1.4" />
        <path d="M-13 -4L-7 -16 -3 -16 0 -4Z" fill={dark} stroke={lit} />
        <path d="M-5 -14L3 -11M0 -18L14 3" stroke={lit} strokeWidth="1.6" />
        <circle cx="-5" cy="-18" r="2.6" fill={dark} />
        <path d="M-11 -19L-5 -23 1 -19Z" fill={dark} stroke={lit} />
      </g>
      <path
        d="M-3 176L27 167 72 163 89 156 101 161 137 157 160 162 176 172 192 172 212 184 249 191 195 196 152 194 115 201 37 190 0 188Z"
        fill={dark}
        stroke={mid}
      />
      <path
        d="M84 160L117 165 138 157 161 162 176 172 189 172 220 186 199 181 185 178 170 178 154 170 158 167 138 160 128 167Z"
        fill={ink}
      />
      <path
        d="M38 182L86 168 105 170 114 181 119 188 130 172 155 179 136 165M143 187L162 173 184 188 195 183"
        stroke={shade}
        strokeWidth="2"
      />
      <path
        d="M70 188L92 179 108 185M120 189L131 178 140 181M158 185L163 181 177 190M210 190L219 187 239 191M419 192L437 183M451 189L478 170M490 193L505 183 520 178M523 195L551 179M567 190L582 179M575 168L600 161"
        stroke={shade}
      />
      <path d="M38 155L56 134 72 135 83 152M561 143L577 133 599 134 622 121" stroke={shade} />
      <path
        fill={dark}
        stroke={mid}
        strokeWidth="1.4"
        d="M54 179Q80 171 82 141L68 118 61 85 42 61 80 82 96 76 101 56 127 40 122 30 130 38 151 31 139 42 168 40 187 26 180 39 205 44 179 43 159 48 127 47 108 60 105 85 82 96 103 89 118 79 113 89 126 95 109 93 98 102 89 101 82 115 98 133 95 160 124 175 89 170Z"
      />
      <path
        d="M73 174L90 152 87 134 76 117 74 97 82 101 95 95 121 94M81 91L101 80 104 60 127 44 153 43"
        stroke={ink}
        strokeWidth="1.6"
      />
      <path
        d="M106 93L114 79 120 79 125 71M140 47L151 58 171 58 187 64M92 144L110 124 117 124 130 116M67 115L44 106 29 92"
        stroke={mid}
        strokeWidth="2.8"
      />
      {[
        [57, 72, 48, 18],
        [88, 62, 27, 17],
        [128, 45, 38, 20],
        [167, 36, 37, 15],
        [198, 43, 23, 11],
        [156, 55, 26, 8],
        [77, 92, 29, 14],
        [106, 86, 17, 12],
        [115, 73, 11, 8],
        [117, 97, 11, 7],
        [106, 125, 14, 9],
        [124, 118, 13, 9],
      ].map(([x, y, a, b], i) => (
        <g key={i}>
          {Array.from({ length: Math.round(a * 1.35) }, (_, j) => {
            const t = rnd() * Math.PI * 2,
              r = Math.sqrt(rnd()),
              dx = Math.cos(t) * r * a,
              dy = Math.sin(t) * r * b;
            const tone = rnd() - (0.36 * dy) / b;
            return (
              <use
                key={j}
                href={"#" + id + "petal"}
                transform={
                  "translate(" +
                  Math.round(x + dx) +
                  " " +
                  Math.round(y + dy) +
                  ") rotate(" +
                  Math.round(75 * rnd()) +
                  ") scale(" +
                  (j < a * 0.64 ? 1.55 : 0.4 + rnd() * 0.67).toFixed(2) +
                  ")"
                }
                fill={
                  j < a * 0.64
                    ? shade
                    : tone < 0.15
                      ? low
                      : tone < 0.44
                        ? mid
                        : tone < 0.68
                          ? ink
                          : tone < 0.91
                            ? lit
                            : white
                }
              />
            );
          })}
        </g>
      ))}
      <path
        d="M199 62q8 0 7 4q-5 1-7-4M175 141q-2-5 7-5q-3 6-7 5M113 105q8 0 8 4q-7 0-8-4M209 74q7-4 7 0q-4 4-7 0M145 139q6-6 8-2q-4 5-8 2"
        fill={lit}
      />
      <path d="M118 204H195M167 199H236M419 201H541M445 206H496M271 213H305M353 214H392" stroke={mid} />
    </g>
  );
};
