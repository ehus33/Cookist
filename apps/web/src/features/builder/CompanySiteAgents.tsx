import { useEffect, useState } from 'react';
import { api, errorMessage } from '../../shared/api';
import type { Session } from '../../shared/types';
import { isCompanyPreview, previewDraft, type CompanyPreview } from './CompanyAgentWorkspace';
import { companyPackages, isAgentLibrary, isCompanyPackage, type CompanyPackage } from './companyPackages';

type HostedAgent = { package: CompanyPackage; status: 'pending' | 'ready' };
type AgentResult = { package: CompanyPackage; positioning?: string; plan?: string[]; draft?: CompanyPreview };

function isHostedAgent(value: unknown): value is HostedAgent {
  return !!value && typeof value === 'object' && 'package' in value && isCompanyPackage(value.package)
    && 'status' in value && (value.status === 'ready' || value.status === 'pending');
}

function isHostedAgents(value: unknown): value is { agents: HostedAgent[] } {
  return !!value && typeof value === 'object' && 'agents' in value && Array.isArray(value.agents)
    && value.agents.every(isHostedAgent);
}

function isAgentResult(value: unknown, pkg: CompanyPackage): value is AgentResult {
  if (!value || typeof value !== 'object' || !('package' in value) || value.package !== pkg) return false;
  if (pkg === 'strategist' && (!('positioning' in value) || typeof value.positioning !== 'string')) return false;
  if ((pkg === 'launch-planner' || pkg === 'company-builder')
    && (!('plan' in value) || !Array.isArray(value.plan) || !value.plan.every(step => typeof step === 'string'))) return false;
  if ((pkg === 'website-copywriter' || pkg === 'company-builder')
    && (!('draft' in value) || !isCompanyPreview(value.draft))) return false;
  return (!('positioning' in value) || typeof value.positioning === 'string')
    && (!('plan' in value) || (Array.isArray(value.plan) && value.plan.every(step => typeof step === 'string')))
    && (!('draft' in value) || isCompanyPreview(value.draft));
}

export function CompanySiteAgents({ site, session, initialPackage }: {
  site: { id: string; status: string }; session: Session; initialPackage?: CompanyPackage;
}) {
  const [owned, setOwned] = useState<CompanyPackage[]>();
  const [agents, setAgents] = useState<HostedAgent[]>();
  const [selection, setSelection] = useState<CompanyPackage | undefined>(initialPackage);
  const [brief, setBrief] = useState('');
  const [result, setResult] = useState<AgentResult>();
  const [error, setError] = useState('');
  const [libraryError, setLibraryError] = useState('');
  const [statusError, setStatusError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmRemoval, setConfirmRemoval] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const base = `/api/deployments/${encodeURIComponent(site.id)}/agents`;

  useEffect(() => {
    const controller = new AbortController();
    api<unknown>('/api/billing/agent-purchases', session, { signal: controller.signal }).then(library => {
      if (!isAgentLibrary(library)) throw new Error('The server returned an invalid agent library.');
      if (!controller.signal.aborted) {
        setOwned(library.purchasedPackages);
        setLibraryError('');
      }
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) {
        setOwned(undefined);
        setLibraryError(errorMessage(failure));
      }
    });
    api<unknown>(base, session, { signal: controller.signal }).then(hosted => {
      if (!isHostedAgents(hosted)) throw new Error('The server returned an invalid agent status.');
      if (!controller.signal.aborted) {
        setAgents(hosted.agents);
        setStatusError('');
      }
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) {
        setAgents(undefined);
        setStatusError(errorMessage(failure));
      }
    });
    return () => controller.abort();
  }, [base, session, refresh]);

  const choices = [...new Set([...(owned ?? []), ...(agents ?? []).map(agent => agent.package)])];
  const selected = selection && choices.includes(selection) ? selection : choices[0];
  const installed = agents?.find(agent => agent.package === selected);
  const hasPurchase = !!selected && !!owned?.includes(selected);

  async function changeAgent(method: 'POST' | 'DELETE') {
    if (!selected) return;
    setBusy(true);
    setError('');
    setResult(undefined);
    try {
      const response = await api<unknown>(`${base}/${encodeURIComponent(selected)}`, session, { method, timeoutMs: 125000 });
      if (!response || typeof response !== 'object' || !('agent' in response)) {
        throw new Error('The server returned an invalid agent status.');
      }
      if (method === 'DELETE' && response.agent === null) {
        setAgents(current => current?.filter(agent => agent.package !== selected));
      } else if (method === 'POST' && isHostedAgent(response.agent) && response.agent.package === selected) {
        const agent = response.agent;
        setAgents(current => [...(current ?? []).filter(item => item.package !== selected), agent]);
      } else {
        throw new Error('The server returned an invalid agent status.');
      }
      setConfirmRemoval(false);
      setRefresh(value => value + 1);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  async function runAgent() {
    if (!selected) return;
    setBusy(true);
    setError('');
    setResult(undefined);
    try {
      const response = await api<unknown>(`${base}/${encodeURIComponent(selected)}/run`, session, {
        method: 'POST', body: { brief }, timeoutMs: 255000,
      });
      if (!isAgentResult(response, selected)) throw new Error('The server returned an invalid agent result.');
      setResult(response);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  return <section aria-labelledby="site-agents-title">
    <h3 id="site-agents-title">Site agents</h3>
    <p>Publish a purchased agent to this AWS site and run it on demand. It produces suggestions or drafts; it does not edit or republish your site. Lambda and Bedrock usage may incur AWS charges.</p>
    {error && <p role="alert">{error}</p>}
    {libraryError && <p role="alert">Agent library unavailable: {libraryError}</p>}
    {statusError && <p role="alert">Site agent status unavailable: {statusError}</p>}
    {((!owned && !libraryError) || (!agents && !statusError)) && <p role="status">Loading site agents...</p>}
    {owned && agents && choices.length === 0 && <p>No purchased agents yet. Open the agent library to purchase one.</p>}
    {selected && <>
      <label>Agent <select value={selected} disabled={busy} onChange={event => {
        if (isCompanyPackage(event.target.value)) setSelection(event.target.value);
        setResult(undefined);
        setConfirmRemoval(false);
      }}>
        {choices.map(pkg => <option value={pkg} key={pkg}>{companyPackages[pkg].name}</option>)}
      </select></label>
      <p role="status">{installed ? installed.status === 'ready' ? 'Published' : 'Publication pending — retry or unpublish.' : 'Not published'}</p>
      {!hasPurchase && <p>Purchase access is unavailable. You can still unpublish this agent.</p>}
      {(!installed || installed.status === 'pending') && <button type="button" disabled={busy || !agents || !hasPurchase || site.status !== 'ready'}
        onClick={() => void changeAgent('POST')}>{installed ? 'Retry publication' : 'Publish agent'}</button>}
      {installed && !confirmRemoval && <button type="button" disabled={busy} onClick={() => setConfirmRemoval(true)}>Unpublish agent</button>}
      {installed && confirmRemoval && <div>
        <p>Remove this agent's AWS function from the selected site? Your purchase remains in your library.</p>
        <button type="button" disabled={busy} onClick={() => void changeAgent('DELETE')}>Confirm unpublish</button>
        <button type="button" disabled={busy} onClick={() => setConfirmRemoval(false)}>Cancel</button>
      </div>}
      {installed?.status === 'ready' && hasPurchase && <>
        <label>Agent brief <textarea value={brief} maxLength={1200} onChange={event => setBrief(event.target.value)} /></label>
        <button type="button" disabled={busy || !brief.trim() || site.status !== 'ready'} onClick={() => void runAgent()}>Run agent</button>
      </>}
      {busy && <p role="status">Working on your agent. This can take a few minutes...</p>}
      {result && <section aria-label="Agent result">
        {result.positioning && <p>{result.positioning}</p>}
        {result.plan && <ol>{result.plan.map((step, index) => <li key={index}>{step}</li>)}</ol>}
        {result.draft && previewDraft(result.draft)}
      </section>}
    </>}
    <button type="button" disabled={busy} onClick={() => setRefresh(value => value + 1)}>Refresh site agents</button>
  </section>;
}
