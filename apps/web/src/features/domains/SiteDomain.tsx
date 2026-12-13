import { useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '../../shared/api';
import type { Session } from '../../shared/types';

const statuses = {
  awaiting_verification: 'Waiting for DNS ownership verification.',
  awaiting_dns: 'Ownership verified. The CNAME is not verified yet.',
  awaiting_https: 'DNS verified. Waiting for the operator to finish HTTPS setup.',
  live: 'Your custom domain is live.',
};
const recovery = {
  txt_missing: 'The ownership TXT record was not found. Check the record name in the authoritative DNS zone. If your provider appends the zone name, enter only the relative name.',
  txt_mismatch: 'The ownership TXT record was found, but its value does not match. Update the TXT record with the exact value shown below and leave it in place.',
  cname_missing: 'A CNAME was not found. After support confirms CloudFront is configured, add the CNAME shown below. Check for an existing A or AAAA record or proxy mode.',
  cname_mismatch: 'The CNAME does not point to this site. After support confirms setup, change the target to the CloudFront hostname shown below and use DNS-only mode.',
  dns_unavailable: 'The DNS check could not complete. Retry before changing records; this does not mean a record is missing.',
  certificate_unverified: 'Ask support to verify that the issued ACM certificate is in us-east-1, covers this exact hostname, and is attached to the distribution. Keep ACM’s DNS validation record for renewal.',
  cloudfront_not_ready: 'Ask support to confirm this hostname is a CloudFront alias, the distribution has finished deploying, and it serves the homepage successfully.',
  https_unreachable: 'The HTTPS check could not connect. Retry, then ask support to check the CloudFront distribution if the problem continues.',
};
type DomainState = { status: 'not_configured' } | {
  status: keyof typeof statuses; hostname: string; txtName: string; txtValue: string; cnameTarget: string;
  issue?: keyof typeof recovery; checkedAt?: string;
};

function isDomainState(value: unknown): value is DomainState {
  if (!value || typeof value !== 'object' || !('status' in value)) return false;
  if (value.status === 'not_configured') return true;
  return typeof value.status === 'string' && Object.hasOwn(statuses, value.status)
    && 'hostname' in value && typeof value.hostname === 'string'
    && /^[a-z0-9-]+(?:\.[a-z0-9-]+){2,}$/.test(value.hostname)
    && 'txtName' in value && value.txtName === `_cookist.${value.hostname}`
    && 'txtValue' in value && typeof value.txtValue === 'string' && /^[a-f0-9]{32}$/.test(value.txtValue)
    && 'cnameTarget' in value && typeof value.cnameTarget === 'string' && /^[a-z0-9-]+\.cloudfront\.net$/.test(value.cnameTarget)
    && (!('issue' in value) || (typeof value.issue === 'string' && Object.hasOwn(recovery, value.issue)))
    && (!('checkedAt' in value) || (typeof value.checkedAt === 'string' && Number.isFinite(Date.parse(value.checkedAt))));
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
      if (!controller.signal.aborted) setError(errorMessage(err));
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
      <h3>Set up {state.hostname}</h3>
      <p role="status">{busy ? 'Checking DNS and HTTPS…' : error ? 'Could not refresh domain status. Showing the last result.' : statuses[state.status]}</p>
      {state.checkedAt && <p>Last checked: <time dateTime={state.checkedAt}>{new Date(state.checkedAt).toLocaleString()}</time></p>}
      <ol className="domain-steps" aria-label="Domain setup progress">
        <li><strong>Verify ownership (TXT)</strong> — {state.status === 'awaiting_verification' ? 'Pending' : 'Verified'}
          <p>Add this TXT record in your DNS provider and keep it in place:</p>
          <p>Name: <code>{state.txtName}</code><br />Value: <code>{state.txtValue}</code></p>
          {state.status === 'awaiting_verification' && state.issue && <p>{recovery[state.issue]}</p>}
        </li>
        <li><strong>Point the subdomain (CNAME)</strong> — {state.status === 'awaiting_verification' ? 'Waiting for ownership' :
          state.status === 'awaiting_dns' ? 'Pending' : 'Verified'}
          <p>After ownership is verified, ask support to attach the hostname and certificate to CloudFront. Wait for support to confirm before changing DNS. Then add this CNAME in DNS-only mode:</p>
          <p>Name: <code>{state.hostname}</code><br />Target: <code>{state.cnameTarget}</code></p>
          {state.status === 'awaiting_dns' && state.issue && <p>{recovery[state.issue]}</p>}
        </li>
        <li><strong>Verify HTTPS</strong> — {state.status === 'live' ? 'Verified' : state.status === 'awaiting_https' ? 'Pending' : 'Waiting for DNS'}
          <p>{state.status === 'awaiting_https' && state.issue ? recovery[state.issue] :
            'Recheck after DNS has propagated. The check verifies the certificate and homepage through the site’s CloudFront distribution.'}</p>
        </li>
      </ol>
      {state.status === 'live' && !error && <a className="app-action-link" href={`https://${state.hostname}`} target="_blank" rel="noreferrer">Open custom domain</a>}
      <button type="button" disabled={busy} onClick={() => void load(false)}>Check domain status</button>
      <details>
        <summary>Recover, change, or remove this domain</summary>
        <p>Use the deployment’s Open site link as a fallback. Fix the first pending step above and recheck after DNS changes propagate.</p>
        <p>To change or remove the hostname, contact support. Coordinate removing the old CNAME with support before detaching the CloudFront alias or deleting the deployment.</p>
      </details>
    </>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
