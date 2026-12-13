import { useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '../../shared/api';
import type { Session } from '../../shared/types';

type Review = { comments: string[]; approved: boolean };

function isReview(value: unknown): value is Review {
  return !!value && typeof value === 'object' && 'approved' in value && typeof value.approved === 'boolean' &&
    'comments' in value && Array.isArray(value.comments) && value.comments.every(comment => typeof comment === 'string');
}

export function ClientReview({ session, disabled }: { session: Session; disabled: boolean }) {
  const [review, setReview] = useState<Review | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function load() {
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    setReview(null);
    try {
      const result = await api<unknown>('/api/builder-draft/preview', session, { signal: controller.signal });
      if (!isReview(result)) throw new Error('The server returned an invalid client review.');
      if (!controller.signal.aborted) setReview(result);
    } catch (cause) {
      if (!controller.signal.aborted) setError(errorMessage(cause));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <div>
    <button className="secondary" type="button" disabled={busy || disabled} onClick={() => void load()}>
      {busy ? 'Loading client feedback...' : 'Check client feedback'}
    </button>
    {review && <div>
      <p role="status">{review.approved ? 'This snapshot was approved by a link holder.' : 'No approval yet.'}</p>
      {review.comments.length > 0
        ? <ul aria-label="Client comments">{review.comments.map((comment, index) => <li key={index}>{comment}</li>)}</ul>
        : <p>No comments yet.</p>}
    </div>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
