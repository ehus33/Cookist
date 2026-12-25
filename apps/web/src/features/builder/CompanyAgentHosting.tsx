import { useEffect, useState } from 'react';
import { api, errorMessage } from '../../shared/api';
import type { Session } from '../../shared/types';
import { companyPackages, downloadBlob, isAgentLibrary, isCompanyPackage, type AgentLibrary as AgentLibraryData, type CompanyPackage } from './companyPackages';
import { CompanySiteAgents } from './CompanySiteAgents';
import { formatAgentPrice, useCompanyAgentCatalog } from './useCompanyAgentCatalog';
import './companyAgents.css';

type Site = { id: string; name: string; status: string };
type Worker = { status: 'pending' | 'healthy' | 'unreachable'; checkedAt?: string };
function AgentLibrary({ session, requestedPackage }: { session: Session; requestedPackage?: CompanyPackage }) {
  const [library, setLibrary] = useState<AgentLibraryData>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [refresh, setRefresh] = useState(0);
  const { prices, error: catalogError } = useCompanyAgentCatalog();
  useEffect(() => {
    const controller = new AbortController();
    api<unknown>('/api/billing/agent-purchases', session, { signal: controller.signal }).then(value => {
      if (!isAgentLibrary(value)) throw new Error('The server returned an invalid agent library.');
      if (!controller.signal.aborted) {
        setLibrary(value);
        setError('');
      }
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(errorMessage(failure));
    });
    return () => controller.abort();
  }, [session, refresh]);

  async function purchase(pkg: CompanyPackage) {
    setBusy(pkg);
    setError('');
    try {
      const result = await api<unknown>('/api/billing/agent-checkout', session, { method: 'POST', body: { package: pkg } });
      if (!result || typeof result !== 'object' || !('url' in result) || typeof result.url !== 'string') {
        throw new Error('The server returned an invalid checkout link.');
      }
      const url = new URL(result.url);
      if (url.protocol !== 'https:' || url.hostname !== 'checkout.stripe.com' || url.port || url.username || url.password) {
        throw new Error('The server returned an invalid checkout link.');
      }
      window.location.assign(url.href);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy('');
    }
  }

  useEffect(() => {
    if (!library || !prices || !requestedPackage) return;
    const url = new URL(location.href);
    if (url.searchParams.get('checkout') !== '1') return;
    url.searchParams.delete('checkout');
    history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`);
    if (library.purchasedPackages.includes(requestedPackage)) return;
    if (!library.availablePackages.includes(requestedPackage)) {
      setError('This agent is not available for purchase.');
      return;
    }
    void purchase(requestedPackage);
  }, [library, prices, requestedPackage]);

  async function download(pkg: CompanyPackage) {
    setBusy(pkg);
    setError('');
    try {
      const response = await fetch(`/api/billing/agent-package/${encodeURIComponent(pkg)}`, {
        headers: { Authorization: `Bearer ${session.token}` }, signal: AbortSignal.timeout(15000),
      });
      if (!response.ok || !response.headers.get('content-type')?.toLowerCase().startsWith('application/zip')) {
        throw new Error('Unable to download the owned agent package. Refresh your library and try again.');
      }
      downloadBlob(await response.blob(), `roolinx-${pkg}.zip`);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy('');
    }
  }

  return <section aria-labelledby="agent-library-title">
    <h3 id="agent-library-title">Agent library</h3>
    <p>A one-time purchase grants this account permission to publish the agent. Compute costs are separate. Access is granted after payment confirmation.</p>
    {catalogError && <p role="alert">Publication prices unavailable: {catalogError}</p>}
    {error && <p role="alert">{error}</p>}
    {!library && !error && <p role="status">Loading agents...</p>}
    {library && !library.purchasedPackages.length && !library.availablePackages.length &&
      <p>No agents are currently available for purchase.</p>}
    {library && <ul>{Object.entries(companyPackages).map(([id, details]) => {
      if (!isCompanyPackage(id)) return null;
      const owned = library.purchasedPackages.includes(id);
      if (!owned && !library.availablePackages.includes(id)) return null;
      return <li key={id}>{details.name}{prices?.[id] !== undefined && ` — ${formatAgentPrice(prices[id])} one-time`}{' '}
        {owned ? <button type="button" disabled={!!busy} onClick={() => void download(id)}>Download package</button>
          : <button type="button" disabled={!!busy || prices?.[id] === undefined} onClick={() => void purchase(id)}>See price and buy</button>}
      </li>;
    })}</ul>}
    <button type="button" disabled={!!busy} onClick={() => setRefresh(value => value + 1)}>Refresh agent library</button>
  </section>;
}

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
  const requested = new URLSearchParams(location.search).get('agent');
  const requestedPackage = isCompanyPackage(requested) ? requested : undefined;
  const [selection, setSelection] = useState('');
  const [libraryOpen, setLibraryOpen] = useState(!!requestedPackage);
  const [agentsOpen, setAgentsOpen] = useState(!!requestedPackage);
  const site = sites.find(candidate => candidate.id === selection) ?? sites[0];
  return <>
    <button type="button" aria-expanded={libraryOpen} onClick={() => setLibraryOpen(value => !value)}>
      {libraryOpen ? 'Hide agent library' : 'Open agent library'}
    </button>
    {libraryOpen && <AgentLibrary session={session} requestedPackage={requestedPackage} />}
    {!site ? <p>No manageable published sites. <a className="app-inline-link" href="/">Open the site workspace</a> to publish one first.</p> : <>
    <label>Published site <select value={site.id} onChange={event => setSelection(event.target.value)}>
      {sites.map(candidate => <option key={candidate.id} value={candidate.id}>{candidate.name}</option>)}
    </select></label>
    <SiteWorker key={`worker-${site.id}`} site={site} session={session} />
    <button type="button" aria-expanded={agentsOpen} onClick={() => setAgentsOpen(value => !value)}>
      {agentsOpen ? 'Hide site agents' : 'Manage site agents'}
    </button>
    {agentsOpen && <CompanySiteAgents key={`agents-${site.id}`} site={site} session={session} initialPackage={requestedPackage} />}
    </>}
  </>;
}
