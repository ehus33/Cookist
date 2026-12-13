import { useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { api, errorMessage } from '../../shared/api';

const waitlistPath = '/api/launch-waitlist';

export function PrelaunchWaitlist({ children }: { children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [availability, setAvailability] = useState<'checking' | 'available' | 'unavailable' | 'error'>('checking');
  const [joined, setJoined] = useState<{ confirmationEmailEnabled: boolean } | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ origin: window.location.origin });
    void api<unknown>(`${waitlistPath}?${query}`, null, { signal: controller.signal }).then(result => {
      if (!result || typeof result !== 'object' || !('available' in result) || typeof result.available !== 'boolean') {
        throw new Error('Unexpected waitlist availability response.');
      }
      if (!controller.signal.aborted) setAvailability(result.available ? 'available' : 'unavailable');
    }).catch(() => {
      if (!controller.signal.aborted) setAvailability('error');
    });
    return () => controller.abort();
  }, []);

  async function join(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError('');
    try {
      const result = await api<unknown>(waitlistPath, null, { method: 'POST', body: {
        email: String(form.get('email') ?? '').trim(), consent: form.get('consent') === 'yes',
      } });
      if (!result || typeof result !== 'object' || !('joined' in result) || result.joined !== true ||
        !('confirmationEmailEnabled' in result) || typeof result.confirmationEmailEnabled !== 'boolean') {
        throw new Error('The server did not confirm your waitlist signup. Please try again.');
      }
      if (dialog.current?.open) dialog.current.close();
      setJoined({ confirmationEmailEnabled: result.confirmationEmailEnabled });
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(false);
    }
  }

  return <div className="launch-waitlist">
    {joined ? <>
      <p role="status"><strong>You’re on the waitlist.</strong> Creating an account is optional.</p>
      <p>{joined.confirmationEmailEnabled
        ? 'If this is your first signup, check your inbox for a confirmation. Your place is saved even if the email doesn’t arrive.'
        : 'No confirmation email is sent from this instance.'}</p>
      {children}
    </> : availability === 'available' ? <button type="button" className="auth-cta" aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>
      Join the waitlist
    </button> : <p role="status">{{
      checking: 'Checking waitlist availability…',
      unavailable: 'The launch waitlist is not available right now.',
      error: 'Could not check waitlist availability. Refresh the page to try again.',
    }[availability]}</p>}
    <dialog ref={dialog} className="launch-signup-dialog" aria-labelledby="launch-waitlist-title">
      <form method="dialog">
        <button type="submit" className="launch-signup-close">Close waitlist</button>
      </form>
      <h2 id="launch-waitlist-title">Join the Roolinx waitlist</h2>
      <p>Leave your email for a launch notice. No account is required.</p>
      <form className="launch-waitlist-form" onSubmit={event => void join(event)}>
        <label>Email address<input name="email" type="email" autoComplete="email" maxLength={254} required /></label>
        <label className="launch-waitlist-consent"><input name="consent" type="checkbox" value="yes" required />
          <span>I’m at least 13 years old and agree to receive a Roolinx launch email.</span>
        </label>
        <p>To leave the waitlist, email <a className="app-inline-link" href="mailto:hello@trymachi.com">hello@trymachi.com</a>.</p>
        <button type="submit" className="auth-cta" disabled={pending}>{pending ? 'Joining...' : 'Join waitlist'}</button>
        {error && <p role="alert">{error}</p>}
      </form>
    </dialog>
  </div>;
}
