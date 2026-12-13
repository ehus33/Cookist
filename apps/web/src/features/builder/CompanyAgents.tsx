import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { api, ApiError, errorMessage } from '../../shared/api';
import type { Session } from '../../shared/types';
import { companyBundle, companyMarketplacePath, companyPackageByteLimit, companyPackages, isCompanyPackage,
  parseCompanyPackage, type CompanyPackage } from './companyPackages';

type CompanyResult<Draft> = { draft?: Draft; plan?: string[]; positioning?: string; historyId: string; package: CompanyPackage };
const path = '/api/builder-draft/company-agents';

export function CompanyAgents<Draft>({ session, canApply, isDraft, onApply }: {
  session: Session;
  canApply: boolean;
  isDraft: (value: unknown) => value is Draft;
  onApply: (draft: Draft) => void;
}) {
  const [result, setResult] = useState<CompanyResult<Draft> | null>();
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState(false);
  const [selectedPackage, setSelectedPackage] = useState<CompanyPackage>(companyBundle);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const controller = useRef<AbortController | null>(null);
  const promptTooLong = new TextEncoder().encode(prompt.trim()).length > 1200;
  const activePackage = result?.package ?? selectedPackage;

  useEffect(() => {
    const active = new AbortController();
    controller.current = active;
    setResult(undefined);
    setError('');
    setBusy(false);
    setImporting(false);
    void api<unknown>(path, session, { signal: active.signal }).then(value => {
      if (active.signal.aborted) return;
      setResult(value === null ? null : parseResult(value, isDraft));
    }).catch(cause => {
      if (!active.signal.aborted) setError(errorMessage(cause));
    });
    return () => active.abort();
  }, [session, isDraft, reload]);

  async function importPackage(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    const signal = controller.current?.signal;
    if (!file || !signal || signal.aborted || busy || importing || result !== null) return;
    setImporting(true);
    setError('');
    try {
      if (file.size > companyPackageByteLimit) throw new Error('Agent packages must be 1 KB or smaller.');
      const text = await file.text();
      if (!signal.aborted) setSelectedPackage(parseCompanyPackage(text));
    } catch (cause) {
      if (!signal.aborted) setError(errorMessage(cause));
    } finally {
      if (!signal.aborted) setImporting(false);
    }
  }

  async function change(event: FormEvent<HTMLFormElement> | null) {
    event?.preventDefault();
    const signal = controller.current?.signal;
    if (!signal || signal.aborted || busy || importing || result === undefined) return;
    if (event && (!prompt.trim() || promptTooLong)) return;
    setBusy(true);
    setError('');
    try {
      const value = await api<unknown>(path, session, event
        ? { method: 'POST', body: { prompt: prompt.trim(), historyId: result?.historyId ?? '',
          ...(activePackage !== companyBundle ? { package: activePackage } : {}) }, signal, timeoutMs: 260_000 }
        : { method: 'DELETE', body: { historyId: result?.historyId ?? '' }, signal });
      if (signal.aborted) return;
      if (!event && value !== null) throw new Error('The server did not confirm that company history was cleared.');
      const next = event ? parseResult(value, isDraft) : null;
      if (next && next.package !== activePackage) throw new Error('The server returned a result for a different agent package.');
      setResult(next);
      if (!next) setSelectedPackage(activePackage);
      setPrompt('');
    } catch (cause) {
      if (signal.aborted) return;
      setError(errorMessage(cause));
      if (cause instanceof ApiError && cause.code === 'company_history_changed') setResult(undefined);
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  return <section className="builder-share-preview" aria-label="Company agents">
    <h3>Company agents</h3>
    <p>Review any local AI results before using them. Nothing is published. <a className="app-inline-link" href={companyMarketplacePath}>Browse agent packages</a>.</p>
    {error && <p role="alert">{error}</p>}
    {result === undefined ? error
      ? <button type="button" className="secondary" onClick={() => setReload(value => value + 1)}>Reload company workspace</button>
      : <p role="status">Loading company workspace...</p>
      : <>
        <p role="status">Active package: {companyPackages[activePackage].name}</p>
        {result ? <p>Clear company history before importing a different package.</p> :
          <label>Import agent package <input type="file" accept=".json,application/json" onChange={event => void importPackage(event)} disabled={busy || importing} /></label>}
        <form onSubmit={event => void change(event)}>
          <label>{result ? 'What should the agents revise?' : 'Company brief'}
            <textarea rows={3} required value={prompt} onChange={event => setPrompt(event.target.value)} disabled={busy} />
          </label>
          {promptTooLong && <p role="alert">Keep your brief or revision within 1,200 UTF-8 bytes.</p>}
          <div className="builder-draft-actions">
            <button type="submit" disabled={busy || importing || !prompt.trim() || promptTooLong}>
              {activePackage === companyBundle ? (result ? 'Refine draft and plan' : 'Generate draft and plan') : (result ? 'Refine result' : 'Run agent')}
            </button>
            {result && <button type="button" className="secondary" disabled={busy} onClick={() => void change(null)}>Clear company history</button>}
          </div>
        </form>
        {busy && <p role="status">Company agents are working. Generation can take a few minutes.</p>}
        {result?.positioning && <><h4>Company positioning</h4><p>{result.positioning}</p></>}
        {result?.plan && <>
          <h4>Launch plan</h4>
          <ol>{result.plan.map((step, index) => <li key={index}>{step}</li>)}</ol>
        </>}
        {result?.draft !== undefined && <>
          <button type="button" className="secondary" disabled={busy || !canApply}
            onClick={() => { if (result.draft !== undefined) onApply(result.draft); }}>Open draft in visual builder</button>
          {!canApply && <p>Finish or cancel the open editor before opening an AI draft.</p>}
        </>}
      </>}
  </section>;
}

function parseResult<Draft>(value: unknown, isDraft: (value: unknown) => value is Draft): CompanyResult<Draft> {
  const invalid = () => new Error('The server returned an invalid company agent result.');
  if (!value || typeof value !== 'object' || !('historyId' in value) || typeof value.historyId !== 'string' || !value.historyId) throw invalid();
  const id = 'package' in value ? value.package : companyBundle;
  if (!isCompanyPackage(id)) throw invalid();
  const result: CompanyResult<Draft> = { historyId: value.historyId, package: id };
  if (id === companyBundle || id === 'website-copywriter') {
    if (!('draft' in value) || !isDraft(value.draft)) throw invalid();
    result.draft = value.draft;
  }
  if (id === companyBundle || id === 'launch-planner') {
    if (!('plan' in value) || !Array.isArray(value.plan) || value.plan.length < 3 || value.plan.length > 5
      || !value.plan.every((step): step is string => typeof step === 'string' && !!step.trim())) throw invalid();
    result.plan = value.plan;
  }
  if (id === 'strategist') {
    if (!('positioning' in value) || typeof value.positioning !== 'string' || !value.positioning.trim()) throw invalid();
    result.positioning = value.positioning;
  }
  return result;
}
