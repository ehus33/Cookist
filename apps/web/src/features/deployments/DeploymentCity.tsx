import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { AlertDeployment } from './DeploymentAlerts';
import type { createCityScene } from './cityScene';
import './deploymentCity.css';

type CityDeployment = AlertDeployment & { region: string };
const statusLabels: Record<AlertDeployment['status'], string> = {
  ready: 'Ready',
  running: 'Running',
  failed: 'Failed',
  deleting: 'Deleting',
  cleanup_failed: 'Cleanup failed',
};

export function DeploymentCity({ sites, emptyMessage, selectedSiteId, selectionContent, canCreate, onCreate, onSelect, onCloseSelection }: {
  sites: CityDeployment[];
  emptyMessage: string;
  selectedSiteId: string | null;
  selectionContent: ReactNode;
  canCreate: boolean;
  onCreate: () => void;
  onSelect: (id: string) => void;
  onCloseSelection: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const labels = useRef(new Map<string, HTMLButtonElement>());
  const scene = useRef<Awaited<ReturnType<typeof createCityScene>> | null>(null);
  const orderedSites = [...sites].sort((a, b) => a.id.localeCompare(b.id));
  const sitesRef = useRef(orderedSites);
  const onSelectRef = useRef(onSelect);
  const [graphics, setGraphics] = useState<'loading' | 'ready' | 'failed'>('loading');
  sitesRef.current = orderedSites;
  onSelectRef.current = onSelect;

  useEffect(() => {
    let cancelled = false;
    const element = canvas.current;
    if (!element) return;
    function lost(event: Event) {
      event.preventDefault();
      cancelled = true;
      scene.current?.dispose();
      scene.current = null;
      setGraphics('failed');
    }
    element.addEventListener('webglcontextlost', lost);
    if (!window.WebGLRenderingContext) {
      setGraphics('failed');
    } else {
      void import('./cityScene')
        .then(({ createCityScene }) => {
          if (cancelled) return null;
          return createCityScene(element, labels.current, () => sitesRef.current, id => onSelectRef.current(id), () => cancelled);
        })
        .then(result => {
          if (!result) return;
          if (cancelled) { result.dispose(); return; }
          scene.current = result;
          setGraphics('ready');
        })
        .catch(error => {
          if (!cancelled) {
            console.error('Could not render deployment city:', error);
            setGraphics('failed');
          }
        });
    }
    return () => {
      cancelled = true;
      element.removeEventListener('webglcontextlost', lost);
      scene.current?.dispose();
      scene.current = null;
    };
  }, []);

  const selectedSite = orderedSites.find(site => site.id === selectedSiteId);

  useEffect(() => { scene.current?.update(sitesRef.current, selectedSiteId); }, [sites, selectedSiteId]);

  return <div className={`deployment-city city-graphics-${graphics}`} role="region" aria-label="City view">
    <canvas ref={canvas} className="city-canvas" aria-label="Interactive city map" />
    <div className="city-heading">
      <div><span className="city-eyebrow">YOUR WORKSPACE</span><h3>Deployment city</h3></div>
      <div className="city-heading-actions">
        <p>Drag to move &middot; shift-drag to turn &middot; scroll to zoom</p>
        {canCreate && <button type="button" className="primary city-create-button" onClick={onCreate}>
          <span aria-hidden="true">+</span> Add deployment
        </button>}
      </div>
    </div>
    {graphics === 'loading' && <p className="city-notice" role="status">Loading the city...</p>}
    {graphics === 'failed' && <p className="city-notice" role="alert">The 3D city could not be displayed. Select a deployment below to manage it or switch to UI view.</p>}
    {sites.length === 0 && <p className="city-empty">{emptyMessage}</p>}
    <div className="city-labels">
      {orderedSites.map(site => <button key={site.id} type="button"
        ref={element => { if (element) labels.current.set(site.id, element); else labels.current.delete(site.id); }}
        className={`city-label city-status-${site.lastUpdateError ? 'alert' : site.status}`}
        aria-pressed={selectedSiteId === site.id} onClick={() => onSelect(site.id)}>
        <strong>{site.name}</strong>
        <span>{site.region} &middot; {statusLabels[site.status]}</span>
        {site.lastUpdateError && <span>Update needs attention</span>}
      </button>)}
    </div>
    {selectedSite && <section className="city-selection" role="region" aria-label={`Manage ${selectedSite.name}`}>
      <header className="city-selection-header">
        <div><h4>{selectedSite.name}</h4><p>{selectedSite.region} &middot; {statusLabels[selectedSite.status]}</p></div>
        <button type="button" className="city-selection-close" aria-label={`Close ${selectedSite.name} actions`}
          onClick={onCloseSelection}>Close</button>
      </header>
      <div className="city-selection-actions">{selectionContent}</div>
    </section>}
  </div>;
}
