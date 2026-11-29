import { useEffect, useState } from 'react';
import { api, errorMessage } from '../../shared/api';
import type { Session } from '../../shared/types';

type MailStatus = { enabled: boolean; recipients: number; limit: number; launch: '' | 'accepted' | 'unconfirmed' };

function isMailStatus(value: unknown): value is MailStatus {
  if (!value || typeof value !== 'object') return false;
  const status = value as Record<string, unknown>;
  return typeof status.enabled === 'boolean' &&
    typeof status.recipients === 'number' && Number.isSafeInteger(status.recipients) && status.recipients >= 0 &&
    typeof status.limit === 'number' && Number.isSafeInteger(status.limit) && status.limit > 0 &&
    (status.launch === '' || status.launch === 'accepted' || status.launch === 'unconfirmed');
}

export function WaitlistEmail({ deploymentId, session }: { deploymentId: string; session: Session }) {
  const [status, setStatus] = useState<MailStatus | null>(null);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const path = `/api/deployments/${encodeURIComponent(deploymentId)}/submissions/email`;

  useEffect(() => {
    const controller = new AbortController();
    void api<unknown>(path, session, { signal: controller.signal }).then(result => {
      if (!isMailStatus(result)) throw new Error('The server returned invalid waitlist email status.');
      if (!controller.signal.aborted) setStatus(result);
    }).catch(cause => {
      if (!controller.signal.aborted) setMessage({ text: errorMessage(cause), error: true });
    });
    return () => controller.abort();
  }, [path, session, refresh]);

  async function send(action: 'test' | 'launch') {
    if (!status || busy) return;
    setBusy(true);
    setMessage(null);
    setReview(false);
    try {
      const result = await api<unknown>(path, session, { method: 'POST', body: { action, recipients: status.recipients } });
      if (!isMailStatus(result) || !result.enabled || (action === 'launch' && result.launch !== 'accepted')) {
        throw new Error('The server did not confirm the send.');
      }
      setStatus(result);
      setMessage({ text: action === 'test' ? 'Email provider accepted the test for the configured inbox.' :
        `Email provider accepted the announcement for ${result.recipients} subscribers.`, error: false });
    } catch (cause) {
      setMessage({ text: errorMessage(cause), error: true });
      setStatus(null);
      setRefresh(current => current + 1);
    } finally {
      setBusy(false);
    }
  }

  return <div className="builder-inbox" role="region" aria-label="Waitlist email">
    <h3>Waitlist email</h3>
    {!status && !message && <p role="status">Loading waitlist email...</p>}
    {status && !status.enabled && <p>Waitlist email is not enabled for this site.</p>}
    {status?.enabled && <>
      <p>Subscribers who opt in and confirm their address can receive one launch announcement. Publish or republish your waitlist page to offer email opt-in.</p>
      <p><strong>{status.recipients}</strong> confirmed {status.recipients === 1 ? 'subscriber' : 'subscribers'} eligible to receive the announcement.</p>
      <div className="waitlist-email-actions">
        <button type="button" className="secondary" disabled={busy || review} onClick={() => void send('test')}>Send test email</button>
        <button type="button" className="secondary" disabled={busy || review} onClick={() => {
          setStatus(null);
          setMessage(null);
          setRefresh(current => current + 1);
        }}>Refresh recipients</button>
        <button type="button" disabled={busy || review || !!status.launch || status.recipients === 0 || status.recipients > status.limit}
          onClick={() => setReview(true)}>Review launch send</button>
      </div>
      {status.recipients > status.limit && !status.launch && <p>The pilot supports up to {status.limit} recipients per announcement. No partial send will be made.</p>}
      {status.launch === 'accepted' && <p>The launch announcement was accepted by the email provider. It cannot be sent again from this site.</p>}
      {status.launch === 'unconfirmed' && <p role="alert">The launch send was attempted but could not be confirmed. Check the email provider. Resending is blocked to prevent duplicates.</p>}
      {review && <div>
        <p>Send the launch announcement to {status.recipients} confirmed {status.recipients === 1 ? 'subscriber' : 'subscribers'}? This cannot be undone.</p>
        <div className="waitlist-email-actions">
          <button type="button" onClick={() => void send('launch')}>Confirm and send</button>
          <button type="button" className="secondary" onClick={() => setReview(false)}>Cancel</button>
        </div>
      </div>}
    </>}
    {busy && <p role="status">Sending...</p>}
    {message && <p role={message.error ? 'alert' : 'status'}>{message.text}</p>}
    {!status && message?.error && <button type="button" className="secondary" onClick={() => {
      setMessage(null);
      setRefresh(current => current + 1);
    }}>Reload email status</button>}
  </div>;
}
