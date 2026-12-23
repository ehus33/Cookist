import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { companyMarketplacePath } from '../builder/companyPackages';
import { demoPath } from '../builder/siteStarters';
import { landingCharacters as characters } from './landingCharacters';
import { LandingCharacterCanvas } from './LandingCharacterCanvas';
import type { LandingCharacterScene } from './landingCharacterScene';
import './landing.css';

const integrations = [
  { name: 'AWS', logo: 'aws', detail: 'Deploy to your account', x: -210, y: -110, turn: -18 },
  { name: 'Terraform', logo: 'terraform', detail: 'Define infrastructure', x: -20, y: -150, turn: 12 },
  { name: 'Stripe', logo: 'stripe', detail: 'Payments and subscriptions', x: 90, y: -100, turn: -12 },
  { name: 'React', logo: 'react', detail: 'Edit site source code', x: 210, y: -160, turn: 18 },
  { name: 'S3', logo: 'aws-s3', detail: 'Host static site files', x: -260, y: 30, turn: 15 },
  { name: 'CloudFront', logo: 'aws-cloudfront', detail: 'Deliver your site globally', x: -100, y: 60, turn: -14 },
  { name: 'Cognito', logo: 'aws-cognito', detail: 'Sign in and manage access', x: 70, y: -30, turn: 16 },
  { name: 'DynamoDB', logo: 'aws-dynamodb', detail: 'Store application data', x: 240, y: 70, turn: -20 },
  { name: 'Lambda', logo: 'aws-lambda', detail: 'Run serverless workers', x: -190, y: 170, turn: -15 },
  { name: 'GitHub Actions', logo: 'github-actions', detail: 'Build and validate changes', x: -60, y: 130, turn: 13 },
  { name: 'Docker', logo: 'docker-icon', detail: 'Run services locally', x: 100, y: 200, turn: -12 },
  { name: 'Resend', logo: 'resend-icon', detail: 'Send transactional email', x: 260, y: 140, turn: 18 },
] as const;

const clamp = (value: number) => Math.min(1, Math.max(0, value));

export function Landing({ error, onSignIn, onSignUp, workspacePreview = false }: {
  error: string; onSignIn: () => void; onSignUp?: () => void; workspacePreview?: boolean;
}) {
  const journey = useRef<HTMLElement>(null);
  const orbit = useRef<HTMLDivElement>(null);
  const connections = useRef<HTMLElement>(null);
  const cards = useRef<(HTMLElement | null)[]>([]);
  const tiles = useRef<(HTMLLIElement | null)[]>([]);
  const sceneRef = useRef<LandingCharacterScene | null>(null);
  const sceneProgress = useRef(0);
  const [graphics, setGraphics] = useState('loading');
  const [active, setActive] = useState(0);

  useEffect(() => {
    const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let frame = 0;
    function draw() {
      frame = 0;
      if (!journey.current || !orbit.current || !connections.current || motion?.matches) return;
      const bounds = journey.current.getBoundingClientRect();
      const progress = clamp(-bounds.top / Math.max(1, bounds.height - window.innerHeight));
      sceneProgress.current = progress;
      sceneRef.current?.update(progress);
      const radius = Math.min(orbit.current.clientWidth * .34, 460);
      cards.current.forEach((card, index) => {
        if (!card) return;
        const angle = (index / characters.length - progress) * Math.PI * 2;
        const depth = (Math.cos(angle) + 1) / 2;
        card.style.transform = `translate3d(${Math.sin(angle) * radius}px,${(depth - .5) * 70}px,0) scale(${.62 + depth * .38}) rotate(${-Math.sin(angle) * 4}deg)`;
        card.style.opacity = String(.42 + depth * .58);
        card.style.zIndex = String(10 + Math.round(depth * 20));
        card.style.setProperty('--word-opacity', String(clamp((depth - .68) / .32)));
      });
      setActive(Math.round(progress * characters.length) % characters.length);
      const field = connections.current.getBoundingClientRect();
      const scatter = 1 - clamp(-field.top / Math.max(1, field.height - window.innerHeight));
      connections.current.style.setProperty('--integration-scatter', String(scatter));
      const spread = Math.min(window.innerWidth / 1100, 1);
      tiles.current.forEach((tile, index) => {
        if (!tile) return;
        const { x, y, turn } = integrations[index];
        tile.style.transform = `translate3d(${x * scatter * spread}px,${y * scatter * spread}px,0) rotate(${turn * scatter}deg)`;
      });
    }
    function schedule() {
      if (!frame && !motion?.matches) frame = requestAnimationFrame(draw);
    }
    schedule();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    motion?.addEventListener('change', schedule);
    return () => {
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      motion?.removeEventListener('change', schedule);
      cancelAnimationFrame(frame);
    };
  }, []);

  function explore(index: number) {
    if (!journey.current) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      cards.current[index]?.scrollIntoView({ block: 'center' });
      setActive(index);
      return;
    }
    const bounds = journey.current.getBoundingClientRect();
    window.scrollTo({
      top: window.scrollY + bounds.top + (bounds.height - window.innerHeight) * index / characters.length,
      behavior: 'smooth',
    });
  }

  return <main className="roolinx-landing" id="landing-start">
    <header className="landing-header">
      <a className="landing-brand" href="#landing-start" aria-label="Roolinx home">
        <img src="/roolinx-mascot.svg" width={38} height={38} alt="Roolinx catgirl mascot" />
        <strong>Roolinx<span>by Machi</span></strong>
      </a>
      <nav aria-label="Explore Roolinx">
        <a className="landing-agents-link" href={companyMarketplacePath}>Company Agents</a>
        <button className="landing-nav-signin" type="button" onClick={onSignIn}>{workspacePreview ? 'Open workspace' : 'Sign in'}</button>
      </nav>
    </header>

    <section className="landing-journey" ref={journey} aria-labelledby="landing-title" id="deployment-path">
      <div className="landing-scene">
        <div className="landing-hero-copy">
          <p className="landing-kicker">Roolinx website builder</p>
          <h1 id="landing-title">Build a site. <br /><em>Deploy to AWS.</em></h1>
          <p className="landing-lede">Start with a template or React. Edit the page, preview it, and deploy to your own AWS account.</p>
          {error && <p className="landing-error" role="alert">{error}</p>}
          <div className="landing-actions">
            <a className="landing-primary" href={demoPath}>Try a sample site</a>
            <button className="landing-secondary" type="button" onClick={onSignUp ?? onSignIn}>
              {workspacePreview ? 'Open workspace' : onSignUp ? 'Create an account' : 'Sign in or sign up'}
            </button>
          </div>
        </div>

        <div className="landing-orbit" ref={orbit} role="group" aria-label="Five ways to bring your ideas to life" data-graphics={graphics}>
          <div className="landing-orbit-ring landing-orbit-ring--outer" aria-hidden="true" />
          <div className="landing-orbit-ring landing-orbit-ring--inner" aria-hidden="true" />
          <LandingCharacterCanvas progress={sceneProgress} sceneRef={sceneRef} onGraphics={setGraphics} />
          {characters.map(({ name, word, color, look }, index) => <figure key={name}
            className="landing-character" ref={element => { cards.current[index] = element; }}
            style={{ '--character-color': color, '--character-index': index } as CSSProperties}>
            <span className="landing-character-word" aria-hidden="true">{word}</span>
            <img src={`/landing/${name.toLowerCase()}.webp`} width={307} height={827}
              alt={`${name}, a catgirl with ${look}`} fetchPriority={index === 0 ? 'high' : 'auto'} draggable={false} />
            <figcaption>{name} / {word}</figcaption>
          </figure>)}
        </div>

        <div className="landing-journey-footer">
          <div className="landing-journey-caption">
            <span className="landing-chapter-number">0{active + 1} / 05</span>
            <p>{characters[active].detail}</p>
          </div>
          <div className="landing-journey-controls" role="group" aria-label="Explore the five possibilities">
            {characters.map(({ word, color }, index) => <button key={word} type="button"
              style={{ '--character-color': color } as CSSProperties}
              aria-pressed={active === index} aria-label={`Explore ${word}`} onClick={() => explore(index)}>
              {word}
            </button>)}
          </div>
          <a className="landing-explore" href="#landing-integrations">Integrations</a>
        </div>
      </div>
    </section>

    <section className="landing-connections" id="landing-integrations" ref={connections} aria-labelledby="landing-connections-title">
      <div className="landing-connections-scene">
        <div className="landing-connections-copy">
          <p className="landing-kicker">Integrations</p>
          <h2 id="landing-connections-title">Code, cloud,<br />and payments.</h2>
          <p>Edit in React, deploy on AWS, and connect your accounts and payments. Here is what runs behind your site.</p>
        </div>
        <div className="landing-integration-field">
          <ul className="landing-integrations" aria-label="Tools in the Roolinx stack">
            {integrations.map(({ name, logo, detail }, index) => <li key={name}
              ref={element => { tiles.current[index] = element; }}>
              <img className="landing-integration-logo" src={`/landing/integrations/${logo}.svg`}
                alt={name} title={name} width={128} height={48} draggable={false} />
              <small>{detail}</small>
            </li>)}
          </ul>
        </div>
        <p className="landing-connections-note">Features depend on your account and environment configuration.</p>
      </div>
    </section>

    <footer className="landing-footer">
      <span>Roolinx by Machi</span>
      <a href="#landing-start">Back to top</a>
    </footer>
  </main>;
}
