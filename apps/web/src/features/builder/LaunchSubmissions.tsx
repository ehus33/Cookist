import { useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '../../shared/api';
import type { Session } from '../../shared/types';
import { isCustomer } from '../crm/CRM';
import { campaignLabel, downloadWaitlist, type CampaignLeadFilter } from './LaunchAnalytics';

const followUpLabels = { new: 'New', contacted: 'Contacted', closed: 'Closed' };
type FollowUpStatus = keyof typeof followUpLabels;
type FollowUp = { status: FollowUpStatus; note: string };
type Lead = { id: string; formId: string; kind: string; name: string; email: string; message: string; createdAt: string; campaign?: string; followUp?: FollowUp };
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
    && (lead.campaign === undefined || typeof lead.campaign === 'string')
    && (lead.followUp === undefined || isFollowUp(lead.followUp));
}

function isFollowUpStatus(value: unknown): value is FollowUpStatus {
  return value === 'new' || value === 'contacted' || value === 'closed';
}

function isFollowUp(value: unknown): value is FollowUp {
  return value !== null && typeof value === 'object' && 'status' in value && isFollowUpStatus(value.status)
    && 'note' in value && typeof value.note === 'string';
}

function LeadFollowUp({ lead, disabled, save }: { lead: Lead; disabled: boolean; save: (followUp: FollowUp) => Promise<void> }) {
  const savedStatus = lead.followUp?.status ?? 'new';
  const savedNote = lead.followUp?.note ?? '';
  const [status, setStatus] = useState<FollowUpStatus>(savedStatus);
  const [note, setNote] = useState(savedNote);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error: boolean }>();
  const normalizedNote = note.trim();
  const tooLong = [...normalizedNote].length > 1000;

  return <details className="lead-follow-up">
    <summary aria-label={`Follow-up for ${lead.name}: ${followUpLabels[savedStatus]}`}>Follow-up: {followUpLabels[savedStatus]}</summary>
    <form onSubmit={async event => {
      event.preventDefault();
      if (disabled || saving || tooLong || (status === savedStatus && normalizedNote === savedNote)) return;
      setSaving(true);
      setFeedback(undefined);
      try {
        await save({ status, note: normalizedNote });
        setNote(normalizedNote);
        setFeedback({ text: 'Follow-up saved.', error: false });
      } catch (cause) {
        setFeedback({ text: errorMessage(cause), error: true });
      } finally {
        setSaving(false);
      }
    }}>
      <label>Status<select value={status} disabled={disabled || saving} onChange={event => {
        if (isFollowUpStatus(event.target.value)) setStatus(event.target.value);
        setFeedback(undefined);
      }}>
        {Object.entries(followUpLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <label>Private note (up to 1,000 characters)<textarea rows={3} value={note} disabled={disabled || saving} onChange={event => {
        setNote(event.target.value);
        setFeedback(undefined);
      }} /></label>
      {tooLong && <p role="alert">Use at most 1,000 characters for the note.</p>}
      <button type="submit" className="secondary" disabled={disabled || saving || tooLong || (status === savedStatus && normalizedNote === savedNote)}>
        {saving ? 'Saving...' : 'Save follow-up'}
      </button>
      {feedback && <p role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
    </form>
  </details>;
}

function LeadCRMImport({ lead, deploymentId, session, disabled }: {
  lead: Lead; deploymentId: string; session: Session; disabled: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error: boolean }>();
  const pending = useRef(false);

  async function addToCRM() {
    if (pending.current || disabled || (feedback && !feedback.error)) return;
    pending.current = true;
    setBusy(true);
    setFeedback(undefined);
    try {
      const result = await api<unknown>(`/api/deployments/${encodeURIComponent(deploymentId)}/crm/customers`, session, {
        method: 'POST', body: { name: lead.name, email: lead.email },
      });
      if (!isCustomer(result)) throw new Error('The server did not confirm a valid CRM customer.');
      setFeedback({ text: 'Added to site CRM. The submission and follow-up are unchanged.', error: false });
    } catch (cause) {
      setFeedback({ text: `Could not add to site CRM: ${errorMessage(cause)}`, error: true });
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return <div className="lead-crm-import">
    <button type="button" className="secondary" aria-label={`Add ${lead.name} to site CRM`}
      disabled={disabled || busy || (feedback !== undefined && !feedback.error)} onClick={() => void addToCRM()}>
      {busy ? 'Adding to CRM...' : 'Add to CRM'}
    </button>
    {feedback && <p role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
  </div>;
}

export function LaunchSubmissions({ deploymentId, session, filter, onClearFilter }: {
  deploymentId: string; session: Session; filter?: CampaignLeadFilter; onClearFilter: () => void;
}) {
  const [leads, setLeads] = useState<Lead[] | null>(null);
  const [error, setError] = useState('');
  const [deleting, setDeleting] = useState(false);
  const path = `/api/deployments/${encodeURIComponent(deploymentId)}/submissions`;
  const visibleLeads = filter ? leads?.filter(lead => {
    if ((lead.campaign || '/') !== filter.tag) return false;
    const timestamp = Date.parse(lead.createdAt);
    if (!Number.isFinite(timestamp)) return false;
    const day = new Date(timestamp).toISOString().slice(0, 10);
    return day >= filter.start && day <= filter.end;
  }) ?? null : leads;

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

  async function saveFollowUp(id: string, followUp: FollowUp) {
    const result = await api<unknown>(`${path}/${encodeURIComponent(id)}`, session, { method: 'PATCH', body: followUp });
    if (!isLead(result) || result.id !== id || result.followUp?.status !== followUp.status || result.followUp.note !== followUp.note) {
      throw new Error('The server did not confirm the follow-up update.');
    }
    setLeads(current => current?.map(lead => lead.id === id ? result : lead) ?? null);
  }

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
    <p>Private to your organization. Delete entries when no longer needed.</p>
    {filter && <>
      <p>Showing {campaignLabel(filter.tag)} from {filter.start} to {filter.end} (UTC). Deleted submissions may still count in analytics.</p>
      <button type="button" className="secondary" onClick={onClearFilter}>Show all submissions</button>
    </>}
    {visibleLeads?.some(lead => lead.kind === 'waitlist') &&
      <button type="button" className="secondary" disabled={deleting} onClick={() => downloadWaitlist(visibleLeads)}>
        {filter ? 'Export filtered waitlist CSV' : 'Export waitlist CSV'}
      </button>}
    {error && <p role="alert">{error}</p>}
    {visibleLeads === null ? (!error && <p role="status">Loading submissions...</p>) : !visibleLeads.length
      ? <p>{filter ? 'No saved submissions match this campaign and date range.' : 'No submissions yet.'}</p> :
      <ul className="builder-inbox-list" role="list">{visibleLeads.map(lead => <li key={lead.id}>
        <div className="builder-inbox-details">
          <div className="builder-inbox-name"><strong>{lead.name}</strong><span>{lead.kind === 'waitlist' ? 'Waitlist' : lead.kind === 'contact' ? 'Contact' : lead.kind}</span></div>
          <p>{lead.email}</p>
          {lead.message && <p className="builder-inbox-message">{lead.message}</p>}
          <SubmissionTime value={lead.createdAt} />
          <LeadFollowUp lead={lead} disabled={deleting} save={followUp => saveFollowUp(lead.id, followUp)} />
          <LeadCRMImport lead={lead} deploymentId={deploymentId} session={session} disabled={deleting} />
        </div>
        <button type="button" className="builder-inbox-delete" aria-label={`Delete submission from ${lead.name}`}
          disabled={deleting} onClick={() => void deleteLead(lead.id)}>Delete</button>
      </li>)}</ul>}
  </div>;
}
