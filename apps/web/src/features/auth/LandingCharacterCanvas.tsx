import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { LandingCharacterScene } from './landingCharacterScene';

type Graphics = 'loading' | 'ready' | 'unavailable' | 'reduced';

export function LandingCharacterCanvas({ progress, sceneRef, onGraphics }: {
  progress: RefObject<number>;
  sceneRef: RefObject<LandingCharacterScene | null>;
  onGraphics: (graphics: Graphics) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [reduced, setReduced] = useState(() => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
  const [graphics, setGraphics] = useState<Graphics>('loading');

  useEffect(() => {
    const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    function change() { setReduced(motion?.matches ?? false); }
    motion?.addEventListener('change', change);
    return () => motion?.removeEventListener('change', change);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let scene: LandingCharacterScene | null = null;
    const element = canvas.current;
    function status(value: Graphics) {
      setGraphics(value);
      onGraphics(value);
    }
    if (reduced) {
      status('reduced');
      return;
    }
    if (!element || !window.WebGL2RenderingContext) {
      status('unavailable');
      return;
    }
    function lost(event: Event) {
      event.preventDefault();
      if (cancelled) return;
      cancelled = true;
      scene?.dispose();
      scene = null;
      sceneRef.current = null;
      console.error('The landing character WebGL context was lost.');
      status('unavailable');
    }
    element.addEventListener('webglcontextlost', lost);
    status('loading');
    void import('./landingCharacterScene')
      .then(({ createLandingCharacterScene }) => {
        if (cancelled) return null;
        return createLandingCharacterScene(element, () => cancelled);
      })
      .then(result => {
        if (!result) return;
        if (cancelled) { result.dispose(); return; }
        scene = result;
        sceneRef.current = result;
        result.update(progress.current);
        status('ready');
      })
      .catch(error => {
        if (cancelled) return;
        scene?.dispose();
        scene = null;
        sceneRef.current = null;
        console.error('Could not render the landing characters:', error);
        status('unavailable');
      });
    return () => {
      cancelled = true;
      element.removeEventListener('webglcontextlost', lost);
      sceneRef.current = null;
      scene?.dispose();
    };
  }, [reduced, progress, sceneRef, onGraphics]);

  return <>
    <canvas key={reduced ? 'reduced' : 'animated'} className="landing-character-canvas" ref={canvas} aria-hidden="true" />
    {graphics === 'unavailable' && <p className="landing-graphics-note" role="status">3D view unavailable. Showing character artwork.</p>}
    {graphics === 'loading' && <p className="landing-graphics-note" role="status">Loading 3D characters...</p>}
  </>;
}
