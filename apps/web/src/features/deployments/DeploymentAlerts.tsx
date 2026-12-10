import { useEffect, useId, useRef, useState } from 'react';
import { api, ApiError, errorMessage } from '../../shared/api';
import type { Session } from '../../shared/types';

export type AlertDeployment = {
  id: string;
  name: string;
  status: 'running' | 'ready' | 'failed' | 'deleting' | 'cleanup_failed';
  url?: string;
  lastUpdateError?: string;
  publishVersion?: number;
};

type Issue = { title: string; detail: string };
type SiteCheck = { url: string; version?: number; checkedAt: string; issue?: string };

export function deploymentAnchor(id: string) {
  return `deployment-${encodeURIComponent(id)}`;
}

function deploymentIssue(site: AlertDeployment): Issue | undefined {
  switch (site.status) {
    case 'cleanup_failed':
      return { title: 'Cleanup failed', detail: 'Resources may still exist and incur charges. Ask an operator to inspect the private Terraform log and state before retrying cleanup.' };
    case 'failed':
      return { title: 'Deployment failed', detail: site.lastUpdateError || 'Ask an operator to inspect the private Terraform log and state before retrying.' };
    default:
      if (site.lastUpdateError) return { title: 'Publish update failed', detail: site.lastUpdateError };
  }
}

function CheckedAt({ value }: { value: string }) {
  return <small>Checked <time dateTime={value}>{new Date(value).toLocaleString()}</time></small>;
}

export function DeploymentAlerts({ sites, session, canCheck, onOpenDeployment }: {
  sites: AlertDeployment[];
  session: Session;
  canCheck: boolean;
  onOpenDeployment?: (id: string) => void;
}) {
  const heading = useId();
  const [selectedId, setSelectedId] = useState('');
  const [checks, setChecks] = useState(new Map<string, SiteCheck>());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  const checkable = sites.filter(site => site.status === 'ready' && site.url);
  const selected = checkable.find(site => site.id === selectedId) ?? checkable[0];
  function latestCheck(site: AlertDeployment) {
    const check = checks.get(site.id);
    return site.status === 'ready' && check?.url === site.url && check?.version === site.publishVersion ? check : undefined;
  }

  const alerts = sites.flatMap(site => {
    const issue = deploymentIssue(site);
    const check = canCheck ? latestCheck(site) : undefined;
    return [
      ...(issue ? [{ site, issue, checkedAt: undefined }] : []),
      ...(check?.issue ? [{ site, issue: { title: 'Public page check failed', detail: check.issue }, checkedAt: check.checkedAt }] : []),
    ];
  });

  async function checkSite() {
    if (!canCheck || !selected?.url || active.current) return;
    const { id, url, publishVersion } = selected;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError('');
    const record = (issue?: string) => setChecks(current => new Map(current).set(id, {
      url, version: publishVersion, checkedAt: new Date().toISOString(), issue,
    }));
    try {
      const result = await api<unknown>(`/api/deployments/${encodeURIComponent(id)}/publish-check`, session, { signal: controller.signal });
      if (!result || typeof result !== 'object' || !('hasForm' in result) || typeof result.hasForm !== 'boolean') {
        throw new Error('The server returned an invalid public page check result.');
      }
      if (!controller.signal.aborted) record();
    } catch (cause) {
      if (controller.signal.aborted) return;
      if (cause instanceof ApiError && cause.status === 502 && (cause.code === 'page_unreachable' || cause.code === 'page_unreadable')) {
        record(errorMessage(cause));
      } else {
        setError(`Could not run the public page check: ${errorMessage(cause)}`);
      }
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  const checked = selected && latestCheck(selected);
  return <section className="deployment-alerts" aria-labelledby={heading}>
    <h3 id={heading}>Deployment alerts</h3>
    <p role="status">{alerts.length === 0 ? 'No deployment alerts.' : `${alerts.length} open ${alerts.length === 1 ? 'alert' : 'alerts'}.`}</p>
    {alerts.length > 0 && <ul className="deployment-alert-list">
      {alerts.map(({ site, issue, checkedAt }) => <li key={`${site.id}:${issue.title}`}>
        <strong>{site.name}: {issue.title}</strong>
        <p>{issue.detail}</p>
        {checkedAt && <CheckedAt value={checkedAt} />}
        <a className="deployment-action-link" href={`#${deploymentAnchor(site.id)}`} onClick={onOpenDeployment ? event => {
          event.preventDefault();
          onOpenDeployment(site.id);
        } : undefined}>View deployment: {site.name}</a>
      </li>)}
    </ul>}
    <p>Deployment status refreshes automatically. Public availability is checked on demand, not monitored continuously.</p>
    {canCheck && selected && <>
      <div className="deployment-health-controls">
        <label>Published site<select value={selected.id} disabled={busy} onChange={event => {
          setSelectedId(event.target.value);
          setError('');
        }}>
          {checkable.map(site => <option key={site.id} value={site.id}>{site.name} ({site.id.slice(0, 8)})</option>)}
        </select></label>
        <button type="button" className="secondary" disabled={busy} onClick={() => void checkSite()}>
          {busy ? 'Checking public page...' : 'Check public page'}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {!busy && !error && checked && !checked.issue && <p role="status">Public page responded successfully. <CheckedAt value={checked.checkedAt} /></p>}
    </>}
  </section>;
}
