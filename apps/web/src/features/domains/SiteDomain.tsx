import { useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '../../shared/api';
import type { Session } from '../../shared/types';

const statuses = {
  awaiting_verification: 'Waiting for DNS ownership verification.',
  awaiting_dns: 'Ownership verified. Ask support to finish the CloudFront setup before switching DNS.',
  awaiting_https: 'DNS verified. Waiting for the operator to finish HTTPS setup.',
  live: 'Your custom domain is live.',
};
type DomainState = { status: 'not_configured' } | {
  status: keyof typeof statuses; hostname: string; txtName: string; txtValue: string; cnameTarget: string;
};

function isDomainState(value: unknown): value is DomainState {
  if (!value || typeof value !== 'object' || !('status' in value)) return false;
  if (value.status === 'not_configured') return true;
  return typeof value.status === 'string' && Object.hasOwn(statuses, value.status)
    && 'hostname' in value && typeof value.hostname === 'string'
    && /^[a-z0-9-]+(?:\.[a-z0-9-]+){2,}$/.test(value.hostname)
    && 'txtName' in value && value.txtName === `_cookist.${value.hostname}`
    && 'txtValue' in value && typeof value.txtValue === 'string' && /^[a-f0-9]{32}$/.test(value.txtValue)
    && 'cnameTarget' in value && typeof value.cnameTarget === 'string' && /^[a-z0-9-]+\.cloudfront\.net$/.test(value.cnameTarget);
}

export function SiteDomain({ session, siteId }: { session: Session; siteId: string }) {
  const [state, setState] = useState<DomainState | null>(null);
  const [hostname, setHostname] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function load(save: boolean) {
    const controller = new AbortController();
    request.current?.abort();
    request.current = controller;
    setBusy(true);
    setError('');
    try {
      const result = await api<unknown>(`/api/deployments/${encodeURIComponent(siteId)}/domain`, session, {
        signal: controller.signal, ...(save ? { method: 'PUT', body: { hostname } } : {}),
      });
      if (!isDomainState(result)) throw new Error('The server returned invalid domain settings.');
      if (!controller.signal.aborted) setState(result);
    } catch (err) {
      if (!controller.signal.aborted) {
        setState(current => current?.status === 'live' ? { ...current, status: 'awaiting_https' } : current);
        setError(errorMessage(err));
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <section aria-label="Custom domain">
    {state === null && <button type="button" disabled={busy} onClick={() => void load(false)}>Manage custom domain</button>}
    {state?.status === 'not_configured' && <form onSubmit={event => { event.preventDefault(); void load(true); }}>
      <label>Domain you already own <input value={hostname} onChange={event => setHostname(event.target.value)} placeholder="www.example.com" maxLength={237} required /></label>
      <button disabled={busy}>Get DNS instructions</button>
    </form>}
    {state && state.status !== 'not_configured' && <>
      <p role="status">{statuses[state.status]}</p>
      <p>Add the TXT record first and leave it in place. Once support confirms the site is configured, add the CNAME in DNS-only mode.</p>
      <ul>
        <li>TXT <code>{state.txtName}</code> → <code>{state.txtValue}</code></li>
        <li>CNAME <code>{state.hostname}</code> → <code>{state.cnameTarget}</code></li>
      </ul>
      {state.status === 'live' && <a href={`https://${state.hostname}`} target="_blank" rel="noreferrer">Open custom domain</a>}
      <button type="button" disabled={busy} onClick={() => void load(false)}>Check domain status</button>
    </>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
