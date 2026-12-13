import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError, errorMessage } from '../../shared/api';
import type { Session } from '../../shared/types';

type CompanyResult<Draft> = { draft: Draft; plan: string[]; historyId: string };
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
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const controller = useRef<AbortController | null>(null);
  const promptTooLong = new TextEncoder().encode(prompt.trim()).length > 1200;

  useEffect(() => {
    const active = new AbortController();
    controller.current = active;
    setResult(undefined);
    setError('');
    setBusy(false);
    void api<unknown>(path, session, { signal: active.signal }).then(value => {
      if (active.signal.aborted) return;
      setResult(value === null ? null : parseResult(value, isDraft));
    }).catch(cause => {
      if (!active.signal.aborted) setError(errorMessage(cause));
    });
    return () => active.abort();
  }, [session, isDraft, reload]);

  async function change(event: FormEvent<HTMLFormElement> | null) {
    event?.preventDefault();
    const signal = controller.current?.signal;
    if (!signal || signal.aborted || busy || result === undefined) return;
    if (event && (!prompt.trim() || promptTooLong)) return;
    setBusy(true);
    setError('');
    try {
      const value = await api<unknown>(path, session, event
        ? { method: 'POST', body: { prompt: prompt.trim(), historyId: result?.historyId ?? '' }, signal, timeoutMs: 260_000 }
        : { method: 'DELETE', body: { historyId: result?.historyId ?? '' }, signal });
      if (signal.aborted) return;
      if (!event && value !== null) throw new Error('The server did not confirm that company history was cleared.');
      setResult(event ? parseResult(value, isDraft) : null);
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
    <p>Local AI drafts a landing page and launch plan from your brief. Review both before using them. Nothing is published.</p>
    {error && <p role="alert">{error}</p>}
    {result === undefined ? error
      ? <button type="button" className="secondary" onClick={() => setReload(value => value + 1)}>Reload company workspace</button>
      : <p role="status">Loading company workspace...</p>
      : <>
        <form onSubmit={event => void change(event)}>
          <label>{result ? 'What should the agents revise?' : 'Company brief'}
            <textarea rows={3} required value={prompt} onChange={event => setPrompt(event.target.value)} disabled={busy} />
          </label>
          {promptTooLong && <p role="alert">Keep your brief or revision within 1,200 UTF-8 bytes.</p>}
          <div className="builder-draft-actions">
            <button type="submit" disabled={busy || !prompt.trim() || promptTooLong}>{result ? 'Refine draft and plan' : 'Generate draft and plan'}</button>
            {result && <button type="button" className="secondary" disabled={busy} onClick={() => void change(null)}>Clear company history</button>}
          </div>
        </form>
        {busy && <p role="status">Company agents are working. Generation can take a few minutes.</p>}
        {result && <>
          <h4>Launch plan</h4>
          <ol>{result.plan.map((step, index) => <li key={index}>{step}</li>)}</ol>
          <button type="button" className="secondary" disabled={busy || !canApply}
            onClick={() => onApply(result.draft)}>Open draft in visual builder</button>
          {!canApply && <p>Finish or cancel the open editor before opening an AI draft.</p>}
        </>}
      </>}
  </section>;
}

function parseResult<Draft>(value: unknown, isDraft: (value: unknown) => value is Draft): CompanyResult<Draft> {
  if (!value || typeof value !== 'object' || !('draft' in value) || !isDraft(value.draft)
    || !('historyId' in value) || typeof value.historyId !== 'string' || !value.historyId
    || !('plan' in value) || !Array.isArray(value.plan) || value.plan.length < 3 || value.plan.length > 5
    || !value.plan.every((step): step is string => typeof step === 'string' && !!step.trim())) {
    throw new Error('The server returned an invalid company draft or launch plan.');
  }
  return { draft: value.draft, plan: value.plan, historyId: value.historyId };
}
