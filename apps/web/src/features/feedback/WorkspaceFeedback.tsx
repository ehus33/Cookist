import { useId, useRef, useState, type FormEvent } from 'react';
import { api, errorMessage } from '../../shared/api';
import type { Session } from '../../shared/types';

const topics = {
  feature: { label: 'Suggest a feature', prompt: 'What would you like Roolinx to help you do?' },
  issue: { label: 'Report a problem', prompt: 'What were you trying to do, and what happened instead?' },
  other: { label: 'Share other feedback', prompt: 'What would you like us to know?' },
};
type Topic = keyof typeof topics;
type Response = { id: string; topic: Topic; message: string; createdAt: string };
const path = '/api/workspace-feedback';

function isTopic(value: unknown): value is Topic {
  return typeof value === 'string' && Object.hasOwn(topics, value);
}

function isFeedback(value: unknown): value is Response {
  return !!value && typeof value === 'object' && 'topic' in value && isTopic(value.topic)
    && 'message' in value && typeof value.message === 'string' && 'id' in value && typeof value.id === 'string'
    && 'createdAt' in value && typeof value.createdAt === 'string' && Number.isFinite(Date.parse(value.createdAt));
}

export function WorkspaceFeedback({ session, canReview, canEmail = false }: { session: Session; canReview: boolean; canEmail?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [topic, setTopic] = useState<Topic | ''>('');
  const [message, setMessage] = useState('');
  const [sent, setSent] = useState(false);
  const [emailReceipt, setEmailReceipt] = useState(false);
  const [receiptNotice, setReceiptNotice] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [responses, setResponses] = useState<Response[] | null>(null);
  const [review, setReview] = useState(false);

  function open() {
    setReview(false);
    setResponses(null);
    setError('');
    setSent(false);
    setReceiptNotice('');
    dialog.current?.showModal();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!topic || pending || !message.trim()) return;
    setPending(true);
    setError('');
    try {
      const requestReceipt = canEmail && emailReceipt;
      const result = await api<unknown>(path, session, {
        method: 'POST', body: { topic, message: message.trim(), ...(requestReceipt ? { emailReceipt: true } : {}) },
      });
      if (!result || typeof result !== 'object' || !('saved' in result) || result.saved !== true) {
        throw new Error('The server did not confirm that your feedback was saved.');
      }
      setSent(true);
      setReceiptNotice(requestReceipt
        ? 'emailReceipt' in result && result.emailReceipt === 'accepted'
          ? 'A confirmation is on its way to your account email.'
          : 'We couldn’t confirm that the email was sent. Your feedback is saved; there’s no need to resubmit.'
        : '');
      setEmailReceipt(false);
      setMessage('');
      setTopic('');
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(false);
    }
  }

  async function load() {
    setReview(true);
    setPending(true);
    setError('');
    try {
      const result = await api<unknown>(path, session);
      if (!Array.isArray(result) || !result.every(isFeedback)) throw new Error('The server returned an invalid feedback inbox.');
      setResponses(result);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(false);
    }
  }

  return <>
    <button type="button" className="workspace-feedback-button" aria-label="Share feedback" aria-haspopup="dialog" title="Share feedback" onClick={open}>
      <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
        <path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H5l1.4-3.3A7.5 7.5 0 1 1 20 11.5Z" />
        <path d="M9 11.5h7m-7 3h4" />
      </svg>
    </button>
    <dialog className="workspace-feedback-dialog" ref={dialog} aria-labelledby={title}
      onCancel={event => { if (pending) event.preventDefault(); }}>
      <div className="workspace-feedback-header">
        <h2 id={title}>{review ? 'Feedback inbox' : 'Share feedback'}</h2>
        <button type="button" className="secondary" disabled={pending} onClick={() => dialog.current?.close()}>Close</button>
      </div>
      {review ? <>
        <p>Private to the platform owner.</p>
        {pending ? <p role="status">Loading feedback...</p> : responses?.length ? <ul className="workspace-feedback-list">
          {responses.map(response => <li key={response.id}>
            <strong>{topics[response.topic].label}</strong>
            <time dateTime={response.createdAt}>{new Date(response.createdAt).toLocaleString()}</time>
            <p>{response.message}</p>
          </li>)}
        </ul> : responses && <p>No feedback yet.</p>}
        <button type="button" className="secondary" disabled={pending} onClick={() => void load()}>Refresh inbox</button>
        <button type="button" className="secondary" disabled={pending} onClick={() => { setReview(false); setError(''); }}>Back to feedback</button>
      </> : sent ? <div role="status"><p>Thanks. Your feedback was saved.</p>{receiptNotice && <p>{receiptNotice}</p>}</div> : <form onSubmit={event => void submit(event)}>
        <p>Tell us what to build next or what could work better. Please don’t include personal information or credentials.</p>
        <label>What would you like to share?
          <select value={topic} required disabled={pending} onChange={event => {
            const value = event.target.value;
            setTopic(isTopic(value) ? value : '');
            setError('');
          }}>
            <option value="">Choose a topic</option>
            {Object.entries(topics).map(([value, item]) => <option key={value} value={value}>{item.label}</option>)}
          </select>
        </label>
        {topic && <label>{topics[topic].prompt}
          <textarea value={message} rows={5} maxLength={2000} required disabled={pending} onChange={event => setMessage(event.target.value)} />
        </label>}
        {canEmail && <label className="workspace-feedback-opt-in">
          <input type="checkbox" checked={emailReceipt} disabled={pending} onChange={event => setEmailReceipt(event.target.checked)} />
          Email a one-time confirmation to my verified account address
        </label>}
        <button type="submit" disabled={!topic || !message.trim() || pending}>{pending ? 'Sending...' : 'Send feedback'}</button>
      </form>}
      {!review && canReview && <button type="button" className="secondary" disabled={pending} onClick={() => void load()}>View feedback inbox</button>}
      {error && <p role="alert">{error}</p>}
    </dialog>
  </>;
}