import { useEffect, useRef, useState } from 'react';
import { loadConnectAndInitialize, type StripeConnectInstance } from '@stripe/connect-js/pure';
import {
  ConnectAccountOnboarding, ConnectComponentsProvider, ConnectNotificationBanner,
  ConnectPayments, ConnectPayoutsList,
} from '@stripe/react-connect-js';
import { api, errorMessage } from '../../shared/api';
import type { Session } from '../../shared/types';

async function fetchSession(session: Session, signal: AbortSignal) {
  const result = await api<unknown>('/api/money/connect/session', session, {
    method: 'POST', signal, timeoutMs: 30000,
  });
  if (!result || typeof result !== 'object' ||
    !('clientSecret' in result) || typeof result.clientSecret !== 'string' || !result.clientSecret ||
    !('publishableKey' in result) || typeof result.publishableKey !== 'string' || !result.publishableKey.startsWith('pk_test_')) {
    throw new Error('Stripe Connect returned an invalid sandbox session.');
  }
  return { clientSecret: result.clientSecret, publishableKey: result.publishableKey };
}

export default function StripeConnectPanel({ session }: { session: Session }) {
  const [instance, setInstance] = useState<StripeConnectInstance | null>(null);
  const [view, setView] = useState<'setup' | 'activity'>('setup');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const latestSession = useRef(session);
  const active = useRef<{ controller: AbortController; instance?: StripeConnectInstance } | null>(null);

  useEffect(() => { latestSession.current = session; }, [session]);
  useEffect(() => () => {
    const connection = active.current;
    active.current = null;
    connection?.controller.abort();
    void connection?.instance?.logout().catch(() => {
      console.warn('Could not end the Stripe sandbox session.');
    });
  }, []);

  async function connect() {
    const controller = new AbortController();
    const connection: NonNullable<typeof active.current> = { controller };
    active.current = connection;
    setError('');
    setLoading(true);
    try {
      const { publishableKey, clientSecret } = await fetchSession(latestSession.current, controller.signal);
      if (controller.signal.aborted) return;
      let firstSecret: string | undefined = clientSecret;
      connection.instance = loadConnectAndInitialize({
        publishableKey,
        fetchClientSecret: async () => {
          controller.signal.throwIfAborted();
          if (firstSecret !== undefined) {
            const secret = firstSecret;
            firstSecret = undefined;
            return secret;
          }
          try {
            return (await fetchSession(latestSession.current, controller.signal)).clientSecret;
          } catch (failure) {
            if (!controller.signal.aborted) setError(`Could not refresh Stripe Connect: ${errorMessage(failure)}`);
            throw failure;
          }
        },
      });
      setInstance(connection.instance);
    } catch (failure) {
      if (!controller.signal.aborted) setError(errorMessage(failure));
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  function show(next: typeof view) {
    setError('');
    setView(next);
  }

  function componentError() {
    setError('Stripe could not load this view. Check your connection or reload Money to try again.');
  }

  return <section className="money-info-card" aria-labelledby="stripe-connect-heading">
    <p className="money-eyebrow">STRIPE CONNECT · SANDBOX</p>
    <h3 id="stripe-connect-heading">Stripe payments and payouts</h3>
    <p>Use test details only. This sandbox does not import live Payment Links or change checkout or bank payouts.</p>
    {error && <p role="alert">{error}</p>}
    {!instance ? <button className="money-add-button" type="button" disabled={loading} onClick={() => void connect()}>
      {loading ? 'Connecting…' : 'Open Stripe sandbox'}
    </button> : <ConnectComponentsProvider connectInstance={instance}>
      <ConnectNotificationBanner onLoadError={componentError} />
      <div className="money-card-title">
        <button type="button" aria-pressed={view === 'setup'} onClick={() => show('setup')}>Account setup</button>
        <button type="button" aria-pressed={view === 'activity'} onClick={() => show('activity')}>Payments and payouts</button>
      </div>
      {view === 'setup'
        ? <ConnectAccountOnboarding onExit={() => show('activity')} onLoadError={componentError} />
        : <><h4>Payments</h4><ConnectPayments onLoadError={componentError} />
          <h4>Payout history</h4><ConnectPayoutsList onLoadError={componentError} /></>}
    </ConnectComponentsProvider>}
  </section>;
}
