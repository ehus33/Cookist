function CompanionCat() {
  return <g className="launch-cat" stroke="#26233c" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
    <ellipse cx="432" cy="416" rx="66" ry="7" fill="#6c1029" opacity=".3" stroke="none" />
    <path className="launch-cat-tail" d="M467 369c23 4 43-15 42-35l-4 3c1-15-8-29-18-28-10 1-9 12-3 16 6 11 1 22-13 23Z" fill="#5b515c" />
    <path className="launch-cat-step launch-cat-step--back" d="M451 373q-2 23 8 34l13 1q8-2 3-8l-9-5 1-24Z" fill="#b7a89f" />
    <path className="launch-cat-step launch-cat-step--front" d="M400 370l-5 29q-11 0-12 8 0 5 12 4l10-2 12-36Z" fill="#b7a89f" />
    <path d="M393 346c20-11 47-18 65-10 18 7 24 24 13 40-12 16-43 19-68 5-12-7-17-24-10-35Z" fill="#ddd1c7" />
    <path d="M425 344q16-10 31-4m-23 13q18-7 30 1m-28 9q20-5 30 1" fill="none" stroke="#b9a9a4" strokeWidth="2" />
    <g className="launch-cat-step launch-cat-step--back-near">
      <path d="M461 365c13 4 15 13 9 23l-9 12q14 0 13 7-1 5-10 5h-15q-6-2-4-10l5-16" fill="#746772" />
      <path d="M460 401q14-3 14 6-1 5-10 5h-13q-2-7 9-11Z" fill="#fff7ec" strokeWidth="2" />
    </g>
    <g className="launch-cat-step launch-cat-step--front-near">
      <path d="m414 373-2 27q-11 1-12 8-1 6 13 5l8-2 11-30" fill="#746772" />
      <path d="M413 401q10-2 9 7l-4 4q-18 5-18-3 0-6 13-8Z" fill="#fff7ec" strokeWidth="2" />
    </g>
    <path d="M363 352q-2 15 9 25l2-5 10 14 3-5 12 10 4-10 5 2q17-15 6-31Z" fill="#fff7ec" />
    <path className="launch-cat-face" d="m360 331-3-24q2-6 8-1l14 11 8-15q3-5 7 0l11 26q14 12 5 29c-9 17-44 17-55 1-7-10-4-20 5-27Z" fill="#e4d7cb" />
    <path d="M360 331l-3-24q2-6 8-1l14 11 8-15q3-5 7 0l11 26q10 10 7 20-6 13-28 9-23 2-31-9-2-8 7-17Z" fill="#655963" stroke="none" />
    <path d="m363 322-2-12 11 9m15-3 4-11 6 15" fill="#dca8ad" stroke="none" />
    <ellipse cx="371" cy="339" rx="6" ry="7" fill="#7bd3ff" strokeWidth="2" />
    <ellipse cx="394" cy="339" rx="6" ry="7" fill="#7bd3ff" strokeWidth="2" />
    <path d="M372 336v5m23-5v5" strokeWidth="3" />
    <path d="M369 335h1m22 0h1" stroke="#fff" strokeWidth="2" />
    <path d="M382 350c-8-9-20-4-19 3 1 8 13 10 19 5 6 5 18 3 19-5 1-7-11-12-19-3Z" fill="#fff7ec" strokeWidth="1.5" />
    <path d="M378 349q4-3 8 0l-4 4Z" fill="#e198a1" strokeWidth="1.5" />
    <path d="M364 353l-14-2m15 6-12 3m45-7 14-2m-13 6 12 3" fill="none" stroke="#fff7ec" strokeWidth="1.5" />
  </g>;
}

export function LandingMascot({ withCat = false }: { withCat?: boolean }) {
  return <svg className="landing-mascot" viewBox="0 0 520 520" aria-hidden="true" focusable="false"
    stroke="#26233c" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
    <g className="landing-mascot-flight">
      <path className="landing-mascot-tail" d="M296 347c36 21 86 1 95-38 6-24-9-44-31-42-10 1-13-13-2-17 36-9 63 23 55 60-10 52-67 81-117 56Z" fill={withCat ? '#bcc9dd' : '#aa91e1'} />
      {withCat && <g fill="#e1e8f2">
        <path d="M207 157c-28 15-24 47-31 73-3 15-14 29-25 34 19 1 32-8 39-21-2 26-12 44-27 53 24 2 42-16 51-45 0 18-3 29-11 38 29-10 41-42 45-73Z" />
        <path d="M306 158c29 13 24 47 35 69 5 12 14 22 25 25-18 6-29-3-37-15 4 25 14 43 29 51-21 2-36-12-45-31 0 19 6 34 15 43-30-6-48-47-51-84Z" />
        <path d="M204 180c-18 29-7 51-29 72m42-57c-10 31-4 59-27 83m117-99c21 23 10 54 28 75m-36-44c5 31 10 49 24 67" fill="none" stroke="#a9b8cb" strokeWidth="2" />
      </g>}
      <g className="landing-mascot-leg-a">
        <path d="M226 325c-5 24-19 42-39 60l21 23c27-14 56-46 60-72Z" fill={withCat ? '#e8eef8' : '#918aca'} />
        <path d="M191 377c-12 5-23 13-27 21l-19 4c-12 3-13 13-6 21 13 14 48 9 63-4l16-20Z" fill="#f3f1fb" />
        <path d="m166 410 21 3 14-13" fill="none" stroke="#7264a9" />
      </g>
      <g className="landing-mascot-leg-b">
        <path d="M256 332c4 29 18 42 39 61l24-17c-11-18-22-36-25-57Z" fill={withCat ? '#f5f8fc' : '#b9ade9'} />
        <path d="M286 387c8 15 21 25 37 28l26 3c15 1 18-13 9-21l-23-9-15-19Z" fill="#fffdf8" />
        <path d="m307 391 15 10 18 2" fill="none" stroke="#7264a9" />
      </g>
      <g className="landing-mascot-arm-a">
        <path d="M225 249c-24-7-40 1-54 15l-31-19-13 20c19 25 47 39 63 31l33-17Z" fill={withCat ? '#e5f1fc' : '#b9ade9'} />
        {withCat && <path d="m140 246 27 16-14 24-10-8 9-17-18-9Z" fill="#82b7e0" strokeWidth="2" />}
        <path d="M145 249c-7-9-7-19-14-20-4 0-5 5-4 10l-18-8c-7-2-13 3-11 9 2 11 15 25 34 29Z" fill="#ffdecf" />
      </g>
      <path d="M241 234h31l5 23-38 5Z" fill="#ffdecf" />
      <path d="M229 248c12 7 28 10 47-3l29 13 4 41-13 37c-24 13-47 16-75-2l-6-38-9-30Z" fill={withCat ? '#fff' : '#e8e4fa'} />
      {withCat ? <>
        <path d="M220 299q39 16 83-1l11 39q-8 9-17 5-6 9-17 5-8 9-19 2-10 7-21-1-12 4-22-4-8 1-14-5Z" fill="#92c2e9" />
        <path d="M211 323q46 22 98-1m-80-14-7 31m24-26-5 32m20-30v32m15-33 5 31m11-35 7 30" fill="none" stroke="#e9f4ff" strokeWidth="3" />
        <path d="M222 262q36 12 72-3m-61 7 5 30m7-27 4 31m14-31v34m13-36-1 34" fill="none" stroke="#b8c5d6" strokeWidth="2.5" />
        <path d="M260 302c-13-9-6-17 0-11 6-6 13 2 0 11Z" fill="#a8d7fa" strokeWidth="2" />
      </> : <>
        <path d="m223 296 11 10 42 3 26-11-6 38c-24 13-47 16-75-2Z" fill="#9d91ce" />
        <path d="m231 253 23 31 27-35m-23 38 1 48" fill="none" stroke="#7565a8" />
        <path d="m260 281 9 12-10 9-10-10Z" fill="#dbf899" />
      </>}
      {!withCat && <g className="landing-mascot-arm-b">
        <path d="M284 255c20-12 36-12 47-14l18-25 21 13c-7 25-16 45-37 47l-28 9Z" fill="#ded6f7" />
        <path d="m349 218 6-14 3-14c2-7 8-7 10-1l1 14 10-9c6-5 11 1 7 7-3 14-10 23-19 29Z" fill="#ffdecf" />
      </g>}
      <g className="landing-mascot-head">
        {withCat ? <>
          <path d="M205 132q-12-32-10-60 33 8 55 38Zm76-21q20-29 50-39 1 36-11 60Z" fill="#e1e8f2" />
          <path d="m204 84 10 35 19-9Zm89 26 22 9 8-34Z" fill="#efbfcf" strokeWidth="2" />
          <path d="M207 165q10-37 52-37t53 39v27c0 26-25 50-53 50s-54-24-54-50Z" fill="#ffe6d8" />
        </> : <>
          <path d="M186 188c-5-25 7-48 18-60l-6-57c4-5 31 8 50 30a78 78 0 0 1 35 1c18-23 37-34 47-33l-4 63c20 22 17 58 8 80l11 15c-16 13-33 10-45 3-27 29-78 27-103-3l-13 3 10-18Z" fill="#a88ddc" />
          <path d="m207 83 7 40 22-18Zm83 22 26 17 5-41Z" fill="#efbfcf" strokeWidth="2.5" />
          <path d="M210 169q26-7 52-35 22 27 50 33v24a52 52 0 0 1-103 0Z" fill="#ffe6d8" />
          <path d="M209 184c9 3 16-2 23-9-2 15-10 22-19 25m75-51c8 16 19 25 31 26" fill="#a88ddc" />
        </>}
        <path d="M220 182q12-10 23 1m34-1q12-10 23 0" fill="none" />
        <g className="landing-mascot-eyes" fill={withCat ? '#54a2d8' : '#594381'} strokeWidth="2">
          <ellipse cx="233" cy="188" rx={withCat ? 8 : 6} ry={withCat ? 11 : 9} />
          <ellipse cx="288" cy="188" rx={withCat ? 8 : 6} ry={withCat ? 11 : 9} />
          {withCat && <path d="M234 184v6m55-6v6" strokeWidth="4" />}
          <path d="M231 184h1m54 0h1" stroke="#fff" strokeWidth="3" />
        </g>
        <path d="M216 203h10m67 0h10" stroke="#df9ea8" />
        <path d="M254 208q6 7 12-1" fill="none" strokeWidth="2.5" />
        {withCat ? <>
          <path d="M191 175c-8-27 10-57 37-68 28-11 60-7 82 12 24 19 27 55 17 83-6 17-6 29 3 43-24-8-28-28-27-50 1-22-8-38-22-49 5 15 3 27-3 38-5-15-15-27-25-39-4 12-13 22-25 28 5-9 7-15 8-22-16 18-22 35-22 53 0 18-8 33-27 40 11-16 13-30 10-50Z" fill="#edf1f8" />
          <path d="M252 113c-23 5-39 23-48 49m60-47c-6 9-9 19-11 30m24-30c23 12 36 31 40 54m-4 13c5 15-5 37 5 50m-110-56c-6 14 1 38-9 53" fill="none" stroke="#a6b5cb" strokeWidth="2" />
          <path d="M211 120q-4-6 1-11 4-6 11-5 3-8 12-7 4-8 13-5 6-7 14-3 7-6 14-1 9-3 15 4 8-2 13 6 8 0 12 7 7 3 8 12l-7 4q-23-23-57-23-27 1-49 22Z" fill="#fff" strokeWidth="2" />
          <path d="M263 93c-24-16-11-34 0-21 12-14 25 5 0 21Zm43 70c-14-4-13-15-4-12 5-10 13-1 4 12Z" fill="#a9d8fa" strokeWidth="2.5" />
          <path d="m216 155 13 6m-15 0 11 5" stroke="#6b9dc6" strokeWidth="2.5" />
        </> : <path d="m296 143 14-9m-10 15 14-9" stroke="#e8fbaf" strokeWidth="4" />}
      </g>
    </g>
    {withCat && <>
      <CompanionCat />
      <g className="launch-mascot-foreground">
        <path d="M289 255q14-5 23 10c6 12 4 25 12 41 6 13-9 24-19 14-9-9-15-30-20-43-4-10-4-18 4-22Z" fill="#e5f1fc" />
        <g className="launch-petting-arm">
          <path d="M352 309c8-3 21-4 30 1 5 3 6 8 2 10-4 2-9-2-15-3 2 5-2 8-7 7l-8-2Z" fill="#ffdecf" strokeWidth="2.5" />
          <path d="M305 306q8-6 21-2l28 3 3 15q-24 9-44 4-15-4-8-20Z" fill="#e5f1fc" />
          <path d="m346 306 8 1 3 15-8 3Z" fill="#82b7e0" strokeWidth="2" />
          <path d="M371 313q6 0 11 3" fill="none" stroke="#bc827f" strokeWidth="1.5" />
        </g>
      </g>
    </>}
  </svg>;
}
