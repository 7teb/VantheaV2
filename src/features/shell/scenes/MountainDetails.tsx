import { base, dark, forest, low, shade, mid, ink, lit, white } from "./primitives.tsx";

export const Cabin = () => {
  return (
    <g>
      <g stroke={lit} strokeWidth="1.25" fill="none" strokeLinecap="round">
        <path className="scene-smoke" d="M449 86q-3 -5 3 -8t2 -9q-5 -4 3 -9" opacity=".58" />
        <path className="scene-smoke" d="M451 83q7 -5 4 -8t6 -8" opacity=".28" style={{ animationDelay: "-2.8s" }} />
      </g>
      <path fill={forest} stroke={ink} strokeWidth="1.6" d="M445 101V86h9v23Z" />
      <path stroke={lit} strokeWidth="2" d="M443 86h13" />
      <path fill={dark} stroke={mid} d="M380 142v-22l25-36 37-1 27 38v21Z" />
      <path fill={low} d="M405 79l38 3 32 41-43-3Z" />
      <path fill={shade} d="M405 79l38 3 14 18-21-9-13 3Z" />
      <path stroke={mid} strokeWidth=".9" d="M412 83l26 36m-18-35 26 36m-18-35 26 36m-18-36 26 36" />
      <path fill={dark} stroke={lit} strokeWidth="1.6" d="M376 140v-21l29-41 29 41v22Z" />
      <path
        stroke={shade}
        d="M381 116h47m-50 4h53m-53 4h53m-53 4h53m-53 4h53m-53 4h53m-46-24h39m-36-5h32m-29-4h26m-23-4h20m-17-4h14m-11-4h8"
      />
      <path d="M365 125l40-53 39 5 38 49-41-2-36-45-34 46Z" fill={base} />
      <path d="M367 123l38-49 38 4 37 47-43-3-32-43-34 44Z" fill={mid} />
      <path d="M405 74l38 4 37 47-46-5Z" fill={low} />
      <path d="M408 77l26 4 12 4 8 10-18-6-4 3-9-6-6 2Z" fill={mid} />
      <path d="M429 80l32 41m-22-39 31 41m-46-37 25 34m-22-28 19 29" stroke={shade} strokeWidth="1" />
      <path
        fill="none"
        stroke={lit}
        strokeLinejoin="round"
        strokeWidth="2.6"
        d="M366 125l39-51 38 4 38 48M405 74l36 50"
      />
      <path d="M435 124h36v17h-36z" fill={forest} />
      <path d="M437 125h33m-32 4h31m-31 4h31m-31 4h31" stroke={shade} strokeWidth=".84" />
      <g fill={ink} stroke={dark} strokeWidth="2.2">
        <path d="M397 108l8-13 8 13v6h-16Z" />
        <path d="M380 120h13v13h-13ZM416 120h13v13h-13ZM442 126h10v10h-10ZM456 127h10v10h-10Z" />
      </g>
      <g className="scene-beam" fill={white}>
        <path d="M398 109l7-12 7 12v4h-14ZM381 121h11v11h-11ZM417 121h11v11h-11Z" />
        <path d="M443 127h8v8h-8ZM457 128h8v8h-8Z" opacity=".7" />
      </g>
      <path fill={shade} stroke={base} strokeWidth="2" d="M398 119h13v22h-13z" />
      <path fill={lit} d="M401 122h7v7h-7z" />
      <path
        strokeWidth="1.6"
        stroke={dark}
        d="M405 95v20m-10-7h20m-29 12v14m-6-8h14m28-6v14m-6-8h14m17 0v11m14-10v10"
      />
      <path
        fill="none"
        stroke={mid}
        strokeWidth="1.6"
        d="M367 142v-9h29v10m-21-10v9m8-9v10m7-10v9m23-1v-8h20m-13 0v8m7-8v8"
      />
      <path d="M362 141h110" stroke={ink} strokeWidth="1.5" />
      <path d="M395 143h19m-21 2h21m-23 2h22" stroke={mid} />
    </g>
  );
};

export const Observatory = () => {
  return (
    <g>
      <path d="M370 139v-27h79v27Z" fill={dark} stroke={mid} strokeWidth="2" />
      <path d="M372 109a37 37 0 0 1 74 0Z" fill={low} stroke={lit} strokeWidth="2" />
      <path d="M372 109a37 37 0 0 1 37-37q-20 1-24 37Z" fill={ink} />
      <path d="M409 72q-16 7-14 37m14-37q18 5 17 37m-17-37q28 4 31 37" stroke={mid} fill="none" />
      <path d="M388 79l9-5 25 34h-14Z" fill={base} />
      <g transform="rotate(-32 402 94)">
        <path fill={shade} stroke={lit} d="M396 94V42h12v52Z" />
        <path fill={dark} stroke={ink} strokeWidth="2" d="M393 51V40h18v11Z" />
        <path d="M396 56h12m-12 8h12m-12 8h12" stroke={lit} />
      </g>
      <path d="M371 118h82v4h-82Z" fill={mid} />
      <path d="M366 111h88v4h-88Z" fill={ink} />
      <path d="M374 125h63v13h-63Z" fill={forest} />
      <path
        className="scene-beam"
        d="M376 126h8v7h-8ZM388 126h8v7h-8ZM400 126h8v7h-8ZM412 126h8v7h-8ZM424 126h8v7h-8Z"
        fill={lit}
      />
      <path d="M446 122h21v19h-21Z" fill={low} stroke={mid} />
      <path d="M452 126h8v7h-8Z" fill={ink} />
      <path d="M458 122V93m-4 9h8" stroke={ink} strokeWidth="1.4" />
      <circle cx="458" cy="93" r="2" fill={white} />
    </g>
  );
};

export const Ranges = ({ id, high }: { id: string; high: boolean }) => {
  const url = (s: string) => "url(#" + id + s + ")";
  return (
    <g>
      <path
        fill={forest}
        stroke={shade}
        d="M37 139l60-40 13 6 41-30 37 20 44-25 16 11 15-3 15 11 5-6 34 22 20-12 17 2 50-38 12 9 23-8 12 10 5-1 35 33 23-10 57 25 52 24Z"
      />
      <path
        d="M95 103l56-28 37 20 44-25 14 11 18-3 15 11 5-5 33 21 20-12 17 3 50-38 12 9 23-8 12 10 5-1 37 34 18-11 60 26v28H95Z"
        fill={url("stipple")}
        opacity=".76"
      />
      <path
        fill={shade}
        d="M205 89l27-19 16 11-2 2-13-7-8 8-2-2Zm34 0 25-11 15 11-7-2-9-5-7 7-3-3-8 7Zm113 9 52-41 12 9 23-8-12 8-15 4-9-7-8 11 2-8-21 22 4-8Z"
      />
      <g transform={high ? "translate(6 -10)" : "translate(0 0)"}>
        <path
          d="M25 145L122 97 136 101 157 85 169 89 204 48 218 63 228 66 242 86 249 83 274 107 291 104 323 136 326 147Z"
          fill={low}
        />
        <path
          d="M204 48L180 103 179 98 155 129 162 106 124 136 121 132 94 144H25L122 97 136 101 157 85 169 89Z"
          fill={shade}
        />
        <path
          d="M33 143L122 97 136 101 157 85 169 89 204 48 218 63 228 66 242 86 249 83 274 107 291 104 323 136 326 147Z"
          fill={url("hatch")}
        />
        <path
          fill={forest}
          d="M204 48l-4 34 9-9 5 17 8-3 5 19 6-5 22 18-12-5-2 6 29 18h-92l21-28-9 7 11-19-9 4 5-13-6 4Z"
        />
        <path
          d="M144 104l15-18 10 3 35-41 14 15 10 3 14 20 7-3 25 24-16-9-9-9-6 2-6 9-8-19-3 5-7-13-7-3-8-13-8 21-1-9-11 18-8 5-16 20 3-10-11 7 5-13Z"
          fill={ink}
        />
        <path fill={white} d="M174 85l30-37 14 15 10 3 11 17-11-12-4 3-10-9-10-10-10 13-6 2-8 13-2-3Z" />
        <path d="M158 122l46-74-21 56 5-18-8 14-1-4-10 15-8 8Zm46-74 5 25-6-13-3 18Z" fill={mid} />
        <path
          d="M36 143L122 97 136 101 157 85 169 89 204 48 218 63 228 66 242 86 249 83 274 107 291 104 323 136"
          fill="none"
          stroke={lit}
          strokeLinejoin="round"
          strokeWidth="1.45"
        />
        <path
          fill="none"
          stroke={mid}
          d="M202 79l-9 12m-5 6-14 17m40-30 6 10 6-4 5 10 18 10m-43-24-11 23-11 9m47-32 6 19 13 7 19 18m-15-30 7 9 14 3m7-5 9 5 8 9"
        />
      </g>
      <g transform={high ? "translate(20 -22)" : "translate(0 0)"}>
        <path d="M251 147L329 94 344 96 381 65 391 72 420 41 445 70 455 66 482 93 492 92 517 116 595 143Z" fill={low} />
        <path
          d="M251 147L329 94 344 96 381 65 391 72 420 41 445 70 455 66 482 93 492 92 517 116 595 143Z"
          fill={url("reverse")}
        />
        <path d="M420 41l-39 73 7-19-12 7-21 12 25-49 10 8Z" fill={shade} />
        <path
          fill={ink}
          d="M320 109l61-44 10 7 29-31 25 29 10-4 27 27-22-14-6-7-9 6-9-6-1 5-15-29-8 24-3-8-23 27 3-11-8-6-4 13-2-5-18 19 1-7Z"
        />
        <path fill={lit} d="M386 80l34-39 25 29-15-10-10-13-13 13-2 6-4-2ZM351 104l30-39 10 7-9-3-13 16-6 3Z" />
        <path
          fill="none"
          d="M251 147L329 94 344 96 381 65 391 72 420 41 445 70 455 66 482 93 492 92 517 116 595 143"
          stroke={lit}
          strokeWidth="1.4"
        />
        <path
          stroke={mid}
          fill="none"
          d="M417 67l-5 9-25 23m34-37 8 17 6 2 9 19m6-20 5-5 17 22 10 2 16 16M380 82l-8 14-22 8"
        />
      </g>
      <path
        fill={low}
        d="M0 139L113 99 128 107 149 108 189 121 213 114 242 120 261 117 307 135 326 133 361 111 385 107 412 114 462 89 489 104 514 85 559 92 640 141V155H0Z"
      />
      <path
        fill={url("stipple")}
        d="M0 139L113 99 128 107 149 108 189 121 213 114 242 120 261 117 307 135 326 133 361 111 385 107 412 114 462 89 489 104 514 85 559 92 640 141V155H0Z"
      />
      <path
        fill="none"
        stroke={mid}
        d="M90 105l23-6 15 8 21 1 40 13 24-7 29 6 19-3 46 18 19-2 35-22 24-4 27 7 50-25 27 15 25-19 45 7"
      />
      <path
        fill={forest}
        d="M36 146l97-37 24 3 8-4 31 16 29 3 33 14 33 4 46-5 21-11 19 1 82-21 26 6 44-19 67 22 14 28Z"
      />
      <path d="M47 148h571v18H47z" fill={base} />
    </g>
  );
};

export const bank_left = [
  [35, 146, 34],
  [48, 148, 45],
  [57, 143, 25],
  [69, 144, 63],
  [77, 147, 30],
  [88, 143, 44],
  [97, 143, 72],
  [110, 142, 58],
  [127, 142, 87],
  [137, 143, 38],
  [146, 143, 60],
  [162, 143, 37],
  [173, 145, 48],
  [183, 142, 26],
  [193, 145, 34],
  [203, 143, 20],
  [214, 146, 26],
  [227, 146, 17],
  [236, 146, 14],
  [244, 146, 11],
];

export const bank_right = [
  [475, 143, 49],
  [488, 143, 70],
  [503, 142, 43],
  [515, 143, 83],
  [529, 144, 53],
  [539, 143, 63],
  [554, 143, 35],
  [562, 146, 56],
  [579, 145, 44],
  [592, 146, 60],
  [604, 145, 23],
];
