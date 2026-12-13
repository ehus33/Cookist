import { useState } from 'react';
import { companyMarketplacePath } from '../builder/companyPackages';
import { LandingMascot } from './LandingMascot';
import './landing.css';

const stages = [
  { title: 'Configure', heading: 'Start with the plan.', detail: 'Shape your site and choose where it runs before sending anything to AWS.', scene: 'draft', line: 'Give your idea a shape.' },
  { title: 'Deploy', heading: 'Send it to the cloud.', detail: 'Launch into your AWS account and follow the deployment from request to ready.', scene: 'launch', line: 'Take it live.' },
  { title: 'Manage', heading: 'Stay in control.', detail: 'Check deployment status, update your site, or remove resources from your workspace.', scene: 'signal', line: "See what's running." },
] as const;

function ChapterArt({ scene }: { scene: typeof stages[number]['scene'] }) {
  return <div className={`landing-chapter-art landing-chapter-art--${scene}`} aria-hidden="true">
    <svg className="landing-chapter-graphic" viewBox="0 0 480 360" fill="none" focusable="false">
      {scene === 'draft' && <>
        <path d="M56 207 218 115 423 199 258 293Z" fill="#463789" stroke="currentColor" />
        <path d="M56 170 218 78 423 162 258 256Z" fill="#7465cb" stroke="currentColor" />
        <path d="M56 133 218 41 423 125 258 219Z" fill="#c7baff" stroke="currentColor" />
        <path d="m105 133 113-64 61 25-113 64zm91 37 113-64 65 26-115 65z" stroke="#48378a" strokeWidth="2" />
        <path d="M56 133v74m367-82v74m-165 20v74" stroke="currentColor" strokeDasharray="4 5" />
      </>}
      {scene === 'launch' && <>
        <ellipse cx="240" cy="248" rx="150" ry="55" stroke="currentColor" />
        <ellipse cx="240" cy="248" rx="109" ry="38" stroke="currentColor" opacity=".55" />
        <path d="M240 281V69m-57 71 57-71 57 71" stroke="currentColor" strokeWidth="2" />
        <path d="M240 37 341 165 240 203 139 165Z" fill="#98d6ff" fillOpacity=".42" stroke="currentColor" />
        <path d="M240 37v166m-101-38 101-26 101 26" stroke="currentColor" />
        <circle cx="240" cy="248" r="7" fill="#d6ff81" />
      </>}
      {scene === 'signal' && <>
        <circle cx="240" cy="180" r="145" stroke="currentColor" strokeDasharray="2 7" />
        <circle cx="240" cy="180" r="113" stroke="currentColor" opacity=".65" />
        <circle cx="240" cy="180" r="72" stroke="currentColor" opacity=".45" />
        <path d="M73 180h334M240 13v334" stroke="currentColor" opacity=".35" />
        <path d="M74 204h81l26-35 33 65 42-109 31 79h119" stroke="#e5ffad" strokeWidth="3" />
        <circle cx="256" cy="125" r="8" fill="#e5ffad" />
      </>}
    </svg>
  </div>;
}

export function Landing({ error, onSignIn, onSignUp }: {
  error: string; onSignIn: () => void; onSignUp?: () => void;
}) {
  const [stage, setStage] = useState(0);
  return <main className="roolinx-landing">
    <header className="landing-header">
      <div className="landing-brand">
        <img src="/roolinx-mascot.svg" width={44} height={44} alt="Roolinx catgirl mascot" />
        <strong>Roolinx</strong><span>By Machi</span>
      </div>
      <a href="#deployment-path">Explore the workflow <span aria-hidden="true">&darr;</span></a>
    </header>
    <section className="landing-hero" id="landing-start" aria-labelledby="landing-title">
      <div className="landing-copy">
        <p className="landing-kicker">Cloud deployment workspace</p>
        <h1 id="landing-title">From draft <em>to deployed.</em></h1>
        <p className="landing-lede">Configure, launch, and manage deployments in your AWS account from one workspace.</p>
        {error && <p className="landing-error" role="alert">{error}</p>}
        <div className="landing-actions">
          {onSignUp && <button className="landing-primary" type="button" onClick={onSignUp}>Create an account <span aria-hidden="true">&#8599;</span></button>}
          <button className={onSignUp ? 'landing-secondary' : 'landing-primary'} type="button" onClick={onSignIn}>
            {onSignUp ? 'Sign in' : 'Sign in or sign up'} <span aria-hidden="true">&rarr;</span>
          </button>
        </div>
        <p><a href={companyMarketplacePath}>Browse the Company Agents marketplace</a></p>
      </div>
      <div className="landing-scene" aria-hidden="true">
        <LandingMascot />
      </div>
    </section>
    <div className="landing-scroll-cue"><span aria-hidden="true">&darr;</span> Scroll to explore</div>
    <section className="landing-workflow" id="deployment-path" aria-labelledby="workflow-title">
      <div className="landing-workflow-title">
        <p className="landing-kicker">The deployment path</p>
        <h2 id="workflow-title">Three steps. One workspace.</h2>
      </div>
      <div className="landing-steps">
        <div className="landing-stage-controls" role="group" aria-label="Deployment stages">
          {stages.map(({ title }, index) => <button key={title} type="button" aria-pressed={stage === index} onClick={() => setStage(index)}>
            <span aria-hidden="true">0{index + 1}</span> {title}
          </button>)}
        </div>
        <div className="landing-stage" aria-live="polite">
          <h3>{stages[stage].heading}</h3>
          <p>{stages[stage].detail}</p>
        </div>
      </div>
    </section>
    <section className="landing-story" aria-label="Deployment walkthrough">
      <div className="landing-story-stage" aria-hidden="true">
        {stages.map(({ scene }) => <ChapterArt key={scene} scene={scene} />)}
        <LandingMascot />
      </div>
      <ol className="landing-chapters">
        {stages.map(({ title, scene, line, detail }, index) => <li className="landing-chapter" key={scene}>
          <p className="landing-kicker">0{index + 1} / {title}</p>
          <h3>{line}</h3>
          <p className="landing-chapter-detail">{detail}</p>
          <div className="landing-chapter-static"><ChapterArt scene={scene} /></div>
        </li>)}
      </ol>
    </section>
    <div className="landing-outro">
      <div className="landing-outro-progress" aria-hidden="true"><span /></div>
      <div className="landing-outro-copy">
        <p className="landing-kicker">Next / Your workspace</p>
        <h2>From first draft to live site.</h2>
        <div className="landing-actions">
          <button className="landing-primary" type="button" onClick={onSignUp ?? onSignIn}>
            {onSignUp ? 'Get started' : 'Open the sign-in page'} <span aria-hidden="true">&#8599;</span>
          </button>
        </div>
        <a href="#landing-start">Back to the start <span aria-hidden="true">&uarr;</span></a>
      </div>
    </div>
  </main>;
}
