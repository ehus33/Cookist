import { useEffect, useState } from 'react';
import { api, errorMessage } from '../../shared/api';
import type { Session } from '../../shared/types';
import { downloadWaitlist } from './LaunchAnalytics';

type Lead = { id: string; formId: string; kind: string; name: string; email: string; message: string; createdAt: string; campaign?: string };
const submissionDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });

function SubmissionTime({ value }: { value: string }) {
  const timestamp = Date.parse(value);
  return <small>{Number.isFinite(timestamp)
    ? <time dateTime={value}>{submissionDate.format(timestamp)} UTC</time>
    : value}</small>;
}

function isLead(value: unknown): value is Lead {
  if (!value || typeof value !== 'object') return false;
  const lead = value as Record<string, unknown>;
  return ['id', 'formId', 'kind', 'name', 'email', 'message', 'createdAt'].every(key => typeof lead[key] === 'string')
    && (lead.campaign === undefined || typeof lead.campaign === 'string');
}

export function LaunchSubmissions({ deploymentId, session }: { deploymentId: string; session: Session }) {
  const [leads, setLeads] = useState<Lead[] | null>(null);
  const [error, setError] = useState('');
  const [deleting, setDeleting] = useState(false);
  const path = `/api/deployments/${encodeURIComponent(deploymentId)}/submissions`;

  useEffect(() => {
    const controller = new AbortController();
    void api<unknown>(path, session, { signal: controller.signal }).then(result => {
      if (!Array.isArray(result) || !result.every(isLead)) throw new Error('The server returned an invalid inbox.');
      if (!controller.signal.aborted) setLeads(result);
    }).catch(cause => {
      if (!controller.signal.aborted) setError(errorMessage(cause));
    });
    return () => controller.abort();
  }, [path, session]);

  async function deleteLead(id: string) {
    if (deleting) return;
    setDeleting(true);
    setError('');
    try {
      const result = await api<unknown>(`${path}/${encodeURIComponent(id)}`, session, { method: 'DELETE' });
      if (!result || typeof result !== 'object' || !('deleted' in result) || result.deleted !== true) {
        throw new Error('The server did not confirm submission deletion.');
      }
      setLeads(current => current?.filter(lead => lead.id !== id) ?? null);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setDeleting(false);
    }
  }

  return <div className="builder-inbox" role="region" aria-label="Submissions">
    <h3>Submissions</h3>
    <p>Private to your organization. Delete entries when no longer needed. This inbox does not send email automatically.</p>
    {leads?.some(lead => lead.kind === 'waitlist') &&
      <button type="button" className="secondary" disabled={deleting} onClick={() => downloadWaitlist(leads)}>Export waitlist CSV</button>}
    {error && <p role="alert">{error}</p>}
    {leads === null ? (!error && <p role="status">Loading submissions...</p>) : !leads.length ? <p>No submissions yet.</p> :
      <ul className="builder-inbox-list" role="list">{leads.map(lead => <li key={lead.id}>
        <div className="builder-inbox-details">
          <div className="builder-inbox-name"><strong>{lead.name}</strong><span>{lead.kind === 'waitlist' ? 'Waitlist' : lead.kind === 'contact' ? 'Contact' : lead.kind}</span></div>
          <p>{lead.email}</p>
          {lead.message && <p className="builder-inbox-message">{lead.message}</p>}
          <SubmissionTime value={lead.createdAt} />
        </div>
        <button type="button" className="builder-inbox-delete" aria-label={`Delete submission from ${lead.name}`}
          disabled={deleting} onClick={() => void deleteLead(lead.id)}>Delete</button>
      </li>)}</ul>}
  </div>;
}
