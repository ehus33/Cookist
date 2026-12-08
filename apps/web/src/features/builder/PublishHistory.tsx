import { useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '../../shared/api';
import type { Session } from '../../shared/types';

type Revision = { version: number; name: string; publishedAt?: string; restoredFrom?: number; changes: string[] };

function isVersion(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function isRevision(value: unknown): value is Revision {
  if (!value || typeof value !== 'object') return false;
  const revision = value as Record<string, unknown>;
  return isVersion(revision.version) && typeof revision.name === 'string'
    && (revision.publishedAt === undefined || (typeof revision.publishedAt === 'string' && Number.isFinite(Date.parse(revision.publishedAt))))
    && (revision.restoredFrom === undefined || (isVersion(revision.restoredFrom) && revision.restoredFrom < revision.version))
    && Array.isArray(revision.changes) && revision.changes.every(change => typeof change === 'string');
}

export function PublishHistory({ deploymentId, session, publishedVersion, status, canRestore, updateError, onStarted }: {
  deploymentId: string; session: Session; publishedVersion: number; status: string; canRestore: boolean;
  updateError?: string; onStarted: () => void;
}) {
  const path = `/api/deployments/${encodeURIComponent(deploymentId)}/publish-history`;
  const section = useRef<HTMLElement>(null);
  const restoreRequest = useRef<AbortController | null>(null);
  const [history, setHistory] = useState<Revision[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [restoreError, setRestoreError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [selected, setSelected] = useState<{ target: Revision; currentVersion: number } | null>(null);
  const [sending, setSending] = useState(false);
  const [restoring, setRestoring] = useState<{ target: number; currentVersion: number } | null>(null);
  const latest = history?.[0].version;
  const rollbackFinished = restoring && status === 'ready' && publishedVersion === restoring.currentVersion + 1 &&
    latest === publishedVersion && history?.[0].restoredFrom === restoring.target;

  useEffect(() => {
    if (window.location.hash === '#publish-history') section.current?.scrollIntoView?.({ block: 'start' });
    return () => restoreRequest.current?.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoadError('');
    void api<unknown>(path, session, { signal: controller.signal }).then(result => {
      if (!Array.isArray(result) || result.length < 1 || result.length > 10 || !result.every(isRevision) ||
        result.some((revision, index) => index > 0 && revision.version !== result[index - 1].version - 1)) {
        throw new Error('The server returned an invalid publish history.');
      }
      if (!controller.signal.aborted) setHistory(result);
    }).catch(error => {
      if (!controller.signal.aborted) { setHistory(null); setLoadError(errorMessage(error)); }
    });
    return () => controller.abort();
  }, [path, session, publishedVersion, status, refresh]);

  const restoreAvailable = canRestore && status === 'ready' && latest === publishedVersion && !sending;
  async function restore() {
    if (!selected || !restoreAvailable || selected.currentVersion !== latest) return;
    const { target, currentVersion } = selected;
    const controller = new AbortController();
    restoreRequest.current = controller;
    setSending(true);
    setRestoreError('');
    setRestoring(null);
    try {
      const result = await api<unknown>(path, session, {
        method: 'POST', body: { version: target.version, currentVersion }, signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (!result || typeof result !== 'object' || !('id' in result) || result.id !== deploymentId ||
        !('status' in result) || result.status !== 'running') {
        throw new Error('The server did not confirm rollback. Refresh the history before retrying.');
      }
      setSelected(null);
      setRestoring({ target: target.version, currentVersion });
      onStarted();
    } catch (error) {
      if (!controller.signal.aborted) { setSelected(null); setRestoreError(errorMessage(error)); setRefresh(value => value + 1); }
    } finally {
      if (!controller.signal.aborted) { restoreRequest.current = null; setSending(false); }
    }
  }

  return <section id="publish-history" ref={section} className="launch-empty" aria-label="Publish history">
    <div className="launch-analytics-heading">
      <h3>Publish history</h3>
      <button type="button" className="secondary" disabled={sending} onClick={() => setRefresh(value => value + 1)}>Refresh history</button>
    </div>
    <p>See up to 10 published designs. Restoring an older design creates a new version and keeps your site URL and collected leads.</p>
    {status === 'running' && <p role="status">{restoring ? `Restoring version ${restoring.target}…` : 'A publish is in progress.'}</p>}
    {rollbackFinished && <p role="status">Version {restoring.target} restored as version {publishedVersion}.</p>}
    {updateError && <p role="alert">{updateError}</p>}
    {(restoreError || loadError) && <p role="alert">{restoreError || loadError}</p>}
    {!history && !loadError && <p role="status">Loading publish history...</p>}
    {history && <ol>{history.map((revision, index) => <li key={revision.version}>
      <strong>Version {revision.version}: {revision.name}</strong>
      {index === 0 && ' — Most recent publish'}
      {revision.publishedAt && <p><time dateTime={revision.publishedAt}>{new Date(revision.publishedAt).toLocaleString()}</time></p>}
      {revision.restoredFrom !== undefined && <p>Restored from version {revision.restoredFrom}</p>}
      <p>{revision.changes.join(' · ')}</p>
      {index !== 0 && canRestore && <button type="button" className="secondary" disabled={!restoreAvailable || !!selected}
        onClick={() => { setRestoreError(''); setSelected({ target: revision, currentVersion: history[0].version }); }}>
        Restore version {revision.version}
      </button>}
    </li>)}</ol>}
    {selected && <section aria-label="Confirm rollback">
      <h4>Restore version {selected.target.version}?</h4>
      <p>This replaces the published page with “{selected.target.name}.” Your current version stays in history.</p>
      {selected.currentVersion !== latest && <p role="alert">The history has changed. Cancel and select a version again.</p>}
      <button type="button" className="primary" disabled={!restoreAvailable || selected.currentVersion !== latest}
        onClick={() => void restore()}>{sending ? 'Starting rollback...' : 'Confirm rollback'}</button>
      <button type="button" className="secondary" disabled={sending} onClick={() => setSelected(null)}>Cancel</button>
    </section>}
  </section>;
}
