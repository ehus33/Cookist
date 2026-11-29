import { useEffect, useRef, useState } from 'react';
import { LandingMascot } from '../auth/LandingMascot';

export function LaunchArtwork() {
  const cue = useRef<HTMLSpanElement>(null);
  const [finale, setFinale] = useState(false);
  const canObserve = typeof IntersectionObserver !== 'undefined';

  useEffect(() => {
    if (!cue.current || !canObserve) return;
    const observer = new IntersectionObserver(([entry]) => setFinale(entry.intersectionRatio === 1), { threshold: 1 });
    observer.observe(cue.current);
    return () => observer.disconnect();
  }, [canObserve]);

  return <div className="launch-art" aria-hidden="true" data-finale={canObserve ? finale : undefined}>
    <span className="launch-art-index">R/01</span>
    <span className="launch-art-orbit" />
    <span className="launch-art-orbit launch-art-orbit--cross" />
    <LandingMascot withCat />
    <span className="launch-art-label">Flight test / 2027</span>
    <span className="launch-art-cue" ref={cue} />
  </div>;
}
