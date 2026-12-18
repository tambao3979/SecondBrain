export function Landscape() {
  return (
    <svg
      aria-hidden="true"
      className="landscape"
      viewBox="0 0 510 205"
      fill="none"
      preserveAspectRatio="xMaxYMax meet"
    >
      <defs>
        <linearGradient id="sun" x2="0" y2="1">
          <stop stopColor="#ffce7e" />
          <stop offset="1" stopColor="#ffe8af" />
        </linearGradient>
        <linearGradient id="water" x2="0" y2="1">
          <stop stopColor="#deebd8" />
          <stop offset="1" stopColor="#9bcebc" />
        </linearGradient>
        <path
          id="fir"
          d="M0 0Q-8 26-9 33L-4 30-12 47-7 45-14 61H-2V68H2V61H14L7 45 12 47 4 30 9 33Z"
        />
      </defs>
      <circle cx="325" cy="88" r="59" fill="url(#sun)" />
      <path
        d="M49 131Q180 113 249 74Q265 65 277 75L321 109 377 83Q420 57 448 76L510 94V205H0Z"
        fill="#c6dfcc"
      />
      <path
        d="M0 150Q74 140 133 106Q166 87 196 103L259 131Q308 155 400 105L510 76V205H0Z"
        fill="#a0ccb8"
      />
      <path
        d="M510 50Q480 43 451 72C426 96 413 104 375 120L300 144H510"
        fill="#78b49e"
      />
      <path
        d="M0 150Q70 122 109 131Q178 155 273 150L510 145V205H0"
        fill="url(#water)"
      />
      <path
        d="M510 84Q447 118 420 125T321 152Q450 152 510 174"
        fill="#4c9581"
      />
      <path
        d="M103 205C203 181 257 184 295 174Q324 164 220 162Q261 156 294 154Q246 146 196 146Q255 151 281 153Q174 162 201 164Q315 168 253 174Q140 181 56 205"
        fill="#f8f6da"
      />
      <path d="M0 135Q140 135 190 168L228 191 125 205H0" fill="#71ac94" />
      <g fill="#408774">
        <use href="#fir" transform="translate(159 124) scale(.71)" />
        <use href="#fir" transform="translate(143 110) scale(.9)" />
        <use href="#fir" transform="translate(399 110) scale(.56)" />
        <use href="#fir" transform="translate(446 83) scale(1.3)" />
        <use href="#fir" transform="translate(472 70) scale(1.4)" />
      </g>
      <g fill="#286e61">
        <path d="M510 143Q453 128 384 160T179 205H510" />
        <use href="#fir" transform="translate(424 113) scale(1.2)" />
        <use href="#fir" transform="translate(487 42) scale(2.1)" />
        <use href="#fir" transform="translate(365 141) scale(.6)" />
      </g>
      <path d="M510 153Q413 150 331 205H510" fill="#1e5a51" />
      <g stroke="#476f62" strokeWidth="2" strokeLinecap="round">
        <path d="M181 54q9-2 14 6 3-9 12-10M212 38q6-1 10 4 1-7 8-8M248 52q4 0 7 3 2-5 6-5" />
      </g>
      <path
        d="M244 92h60m-46-6h27m42 40h59m-25-6h11m-56 41h34m-37 6h15"
        stroke="#fff"
        strokeOpacity=".75"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </svg>
  );
}
