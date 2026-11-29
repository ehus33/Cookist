import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { LandingMascot } from '../auth/LandingMascot';
import './launch.css';

const launchDateTime = '2027-01-04T00:00:00-08:00';
const launchAt = Date.parse(launchDateTime);

export function LaunchGate({ children }: { children: ReactNode }) {
  const [remaining, setRemaining] = useState(() => launchAt - Date.now());

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    function tick() {
      const timeLeft = launchAt - Date.now();
      setRemaining(timeLeft);
      if (timeLeft > 0) timer = setTimeout(tick, timeLeft % 1000 || 1000);
    }

    tick();
    return () => clearTimeout(timer);
  }, []);

  if (remaining <= 0) return children;

  const seconds = Math.ceil(remaining / 1000);
  const countdown = [
    { label: 'Days', value: Math.floor(seconds / 86400) },
    { label: 'Hours', value: Math.floor(seconds / 3600) % 24 },
    { label: 'Minutes', value: Math.floor(seconds / 60) % 60 },
    { label: 'Seconds', value: seconds % 60 },
  ];

  return <main className="launch-page">
    <header className="launch-brand">
      <img src="/roolinx-mascot.svg" width={44} height={44} alt="" />
      <strong>Roolinx</strong><span>By Machi</span>
    </header>
    <section className="launch-content" aria-labelledby="launch-title">
      <p className="launch-label">Coming soon</p>
      <h1 id="launch-title">Roolinx is almost here.</h1>
      <p className="launch-date">Launching <time dateTime={launchDateTime}>January 4, 2027 at midnight Pacific Time</time>.</p>
      <dl className="launch-countdown" role="timer" aria-label="Time until launch">
        {countdown.map(({ label, value }) => <div key={label}>
          <dt>{label}</dt>
          <dd>{String(value).padStart(2, '0')}</dd>
        </div>)}
      </dl>
    </section>
    <div className="launch-art" aria-hidden="true">
      <span className="launch-art-index">R/01</span>
      <span className="launch-art-orbit" />
      <span className="launch-art-orbit launch-art-orbit--cross" />
      <LandingMascot />
      <span className="launch-art-label">Flight test / 2027</span>
    </div>
  </main>;
}
