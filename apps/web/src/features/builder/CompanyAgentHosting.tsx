import { useEffect, useState } from 'react';
import { api, errorMessage } from '../../shared/api';
import type { Session } from '../../shared/types';
import './companyAgents.css';

type Site = { id: string; name: string; status: string };
type Worker = { status: 'pending' | 'healthy' | 'unreachable'; checkedAt?: string };

async function requestWorker(siteId: string, session: Session, method: 'GET' | 'POST' | 'DELETE', signal?: AbortSignal): Promise<Worker | null> {
  const result = await api<unknown>(`/api/deployments/${encodeURIComponent(siteId)}/site-worker`, session, { method, signal });
  if (result && typeof result === 'object' && 'worker' in result) {
    const worker = result.worker;
    if (worker === null) return null;
    if (worker && typeof worker === 'object' && 'status' in worker) {
      if (worker.status === 'pending') return { status: worker.status };
      if ((worker.status === 'healthy' || worker.status === 'unreachable') && 'checkedAt' in worker
        && typeof worker.checkedAt === 'string' && Number.isFinite(Date.parse(worker.checkedAt))) {
        return { status: worker.status, checkedAt: worker.checkedAt };
      }
    }
  }
  throw new Error('The server returned an invalid worker status.');
}

function SiteWorker({ site, session }: { site: Site; session: Session }) {
  const [worker, setWorker] = useState<Worker | null>();
  const [readError, setReadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [saving, setSaving] = useState(false);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    if (saving) return;
    const controller = new AbortController();
    requestWorker(site.id, session, 'GET', controller.signal).then(value => {
      if (!controller.signal.aborted) {
        setReadError('');
        setWorker(value);
      }
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setReadError(errorMessage(error));
    });
    return () => controller.abort();
  }, [site.id, session, refresh, saving]);

  async function changeWorker(method: 'POST' | 'DELETE') {
    setSaving(true);
    setActionError('');
    try {
      setWorker(await requestWorker(site.id, session, method));
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  return <section className="company-site-worker">
    <h3>Site uptime worker</h3>
    <p>Checks the published page about once a minute while the hosting gateway is online. It does not restart or republish your site. No usage charges are collected in this preview.</p>
    <p role="status">{worker === undefined ? (readError ? 'Status unavailable' : 'Loading worker status...')
      : worker === null ? 'Not running' : worker.status === 'pending' ? 'Published — waiting for the first check'
        : worker.status === 'healthy' ? 'Last check: reachable' : 'Last check: unreachable'}{worker?.checkedAt &&
          <> · <time dateTime={worker.checkedAt}>{new Date(worker.checkedAt).toLocaleString()}</time></>}</p>
    {readError && <p role="alert">{readError}</p>}
    {actionError && <p role="alert">{actionError}</p>}
    <div className="company-site-worker-actions">
      {worker ? <button type="button" disabled={saving} onClick={() => void changeWorker('DELETE')}>Pause worker</button>
        : <button type="button" disabled={saving || worker === undefined || site.status !== 'ready'} onClick={() => void changeWorker('POST')}>Publish worker</button>}
      <button type="button" disabled={saving} onClick={() => setRefresh(value => value + 1)}>Refresh status</button>
    </div>
  </section>;
}

export function CompanyAgentHosting({ sites, session }: { sites: Site[]; session: Session }) {
  const [selection, setSelection] = useState('');
  const site = sites.find(candidate => candidate.id === selection) ?? sites[0];
  if (!site) return <p>No manageable published sites. <a className="app-inline-link" href="/">Open the site workspace</a> to publish one first.</p>;
  return <>
    <label>Published site <select value={site.id} onChange={event => setSelection(event.target.value)}>
      {sites.map(candidate => <option key={candidate.id} value={candidate.id}>{candidate.name}</option>)}
    </select></label>
    <SiteWorker key={site.id} site={site} session={session} />
  </>;
}
