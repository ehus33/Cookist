import { useState } from 'react';
import { companyMarketplacePath } from '../builder/companyPackages';
import { demoPath } from '../builder/siteStarters';
import './landing.css';

const stages = [
  { title: 'Configure', heading: 'Start with the plan.', detail: 'Shape your site and choose where it runs before sending anything to AWS.', layer: 'draft', labelX: 374, labelY: 83, leader: 'l47-36h99', pinX: 323, pinY: 130, symbol: 'M148 102h25v19h-25zm5 6h15m-15 6h9m19-8h16m-16 7h30m-30 7h23' },
  { title: 'Deploy', heading: 'Send it to the cloud.', detail: 'Launch into your AWS account and follow the deployment from request to ready.', layer: 'launch', labelX: 15, labelY: 173, leader: 'l-14-14H15', pinX: 65, pinY: 95, symbol: 'M165 106l10-10 10 10m-10-10v25m-19-4v9h38v-9' },
  { title: 'Manage', heading: 'Stay in control.', detail: 'Check deployment status, update your site, or remove resources from your workspace.', layer: 'signal', labelX: 389, labelY: 343, leader: 'l60-16h82', pinX: 323, pinY: 130, symbol: 'M148 117h12l7-9 9 14 12-23 8 18h14' },
] as const;

function DeploymentStack({ stage }: { stage: number }) {
  return <svg className="landing-stack" id="deployment-stack" viewBox="0 0 480 415" aria-hidden="true" focusable="false">
    <path className="landing-stack-floor" d="M37 337 212 261 437 349 261 425ZM93 359l177-76m-120 99 178-76m-121 98 177-76M81 318l225 88M125 299l224 88M168 280l225 88" />
    <path className="landing-stack-guides" d="M65 95v248m147-312v248m179-180v248M244 177v217" />
    {[...stages].reverse().map(({ layer, symbol, leader, pinX, pinY }, reverseIndex) => {
      const index = stages.length - 1 - reverseIndex;
      return <g key={layer} className={`landing-layer landing-layer--${layer}${stage === index ? ' is-selected' : ''}`}>
        <path className="landing-layer-edge" d="M65 95l179 70 147-66v12l-147 66-179-70Z" />
        <path className="landing-layer-face" d="m65 95 147-64 179 68-147 66Z" />
        <path className="landing-layer-inset" d="m103 95 110-48 141 53-110 49Z" />
        <g transform="matrix(1 .39 -1 .43 162 -20)">
          <path className="landing-layer-symbol" d={symbol} />
        </g>
        <g className="landing-stack-annotation">
          <path className="landing-stack-leader" d={`M${pinX} ${pinY}${leader}`} />
          <circle className="landing-stack-pin" cx={pinX} cy={pinY} r="3" />
        </g>
      </g>;
    })}
    {stages.map(({ title, layer, labelX, labelY }, index) => <text key={layer}
      className={`landing-stack-annotation landing-stack-label landing-layer--${layer}${stage === index ? ' is-selected' : ''}`}
      x={labelX} y={labelY}>0{index + 1} {title}</text>)}
  </svg>;
}

export function Landing({ error, onSignIn, onSignUp }: {
  error: string; onSignIn: () => void; onSignUp?: () => void;
}) {
  const [stage, setStage] = useState(0);
  return <main className="roolinx-landing" id="landing-start">
    <header className="landing-header">
      <div className="landing-brand">
        <img src="/roolinx-mascot.svg" width={44} height={44} alt="Roolinx catgirl mascot" />
        <strong>Roolinx</strong><span>By Machi</span>
      </div>
      <a href={companyMarketplacePath}>Company Agents <span aria-hidden="true">&#8599;</span></a>
    </header>
    <div className="landing-hero">
      <section className="landing-copy" aria-labelledby="landing-title">
        <p className="landing-kicker">Cloud deployment workspace</p>
        <h1 id="landing-title">From draft <em>to deployed.</em></h1>
        <p className="landing-lede">Configure, launch, and manage deployments in your AWS account from one workspace.</p>
        {error && <p className="landing-error" role="alert">{error}</p>}
        <div className="landing-actions">
          <a className="landing-primary" href={demoPath}>Try a sample site <span aria-hidden="true">&#8599;</span></a>
          {onSignUp && <button className="landing-secondary" type="button" onClick={onSignUp}>Create an account <span aria-hidden="true">&#8599;</span></button>}
          <button className="landing-secondary" type="button" onClick={onSignIn}>
            {onSignUp ? 'Sign in' : 'Sign in or sign up'} <span aria-hidden="true">&rarr;</span>
          </button>
        </div>
        <a className="landing-explore" href="#deployment-path">Explore the workflow <span aria-hidden="true">&darr;</span></a>
      </section>
      <div className="landing-diagram-track" id="deployment-path">
        <section className="landing-diagram" aria-labelledby="workflow-title">
          <header className="landing-diagram-header">
            <div>
              <p className="landing-kicker">Fig. 01 / Deployment stack</p>
              <h2 id="workflow-title">Three steps. One workspace.</h2>
            </div>
            <p className="landing-view-label">
              Exploded view <span aria-hidden="true">&darr; Scroll to separate</span>
            </p>
          </header>
          <DeploymentStack stage={stage} />
          <div className="landing-stage-controls" role="group" aria-label="Deployment stages">
            {stages.map(({ title, layer }, index) => <button key={title} className={`landing-layer--${layer}`} type="button"
              aria-pressed={stage === index} aria-controls="deployment-stage" onClick={() => setStage(index)}>
              <span aria-hidden="true">0{index + 1}</span> {title}
            </button>)}
          </div>
          <div className="landing-stage" id="deployment-stage" aria-live="polite">
            <h3>{stages[stage].heading}</h3>
            <p>{stages[stage].detail}</p>
          </div>
        </section>
      </div>
    </div>
    <div className="landing-outro">
      <div>
        <p className="landing-kicker">Next / Your workspace</p>
        <h2>From first draft to live site.</h2>
      </div>
      <div className="landing-actions">
        <button className="landing-primary" type="button" onClick={onSignUp ?? onSignIn}>
          {onSignUp ? 'Get started' : 'Open the sign-in page'} <span aria-hidden="true">&#8599;</span>
        </button>
      </div>
    </div>
  </main>;
}
