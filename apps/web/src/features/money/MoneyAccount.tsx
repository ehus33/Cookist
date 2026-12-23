import { lazy, Suspense, useEffect, useState } from 'react';
import { api, errorMessage } from '../../shared/api';
import type { Session } from '../../shared/types';

const StripeConnectPanel = import.meta.env.DEV && import.meta.env.VITE_CONNECT_SANDBOX === 'true'
  ? lazy(() => import('./StripeConnectPanel')) : null;

type MoneyAccountStatus =
  | { status: 'not_configured' }
  | { status: 'not_opened' | 'pending' | 'restricted' | 'closed'; currency?: string }
  | { status: 'active'; currency: 'USD'; availableCents: number; pendingCents: number; postedInterestCents: number };

function isMoneyAccountStatus(value: unknown): value is MoneyAccountStatus {
  if (!value || typeof value !== 'object' || !('status' in value)) return false;
  const account = value as Record<string, unknown>;
  if (account.status === 'not_configured') return true;
  if (['not_opened', 'pending', 'restricted', 'closed'].includes(String(account.status))) {
    return account.currency === undefined || account.currency === 'USD';
  }
  return account.status === 'active' && account.currency === 'USD'
    && ['availableCents', 'pendingCents', 'postedInterestCents'].every(key =>
      Number.isSafeInteger(account[key]) && Number(account[key]) >= 0);
}

function statusLabel(status: MoneyAccountStatus['status']): string {
  switch (status) {
    case 'not_configured': return 'Partner not connected';
    case 'not_opened': return 'Account not opened';
    case 'pending': return 'Setup pending';
    case 'active': return 'Account active';
    case 'restricted': return 'Action needed';
    case 'closed': return 'Account closed';
  }
}

function statusDescription(status: MoneyAccountStatus['status']): string {
  switch (status) {
    case 'not_configured':
      return 'No account is open, no deposits are accepted, and no money is held or earning interest through Roolinx.';
    case 'not_opened':
      return 'Your account has not been opened by the bank partner.';
    case 'pending':
      return 'The bank partner is still processing your account setup.';
    case 'active':
      return 'Balances below are reported by the bank partner. Deposits, withdrawals, and autopay are not enabled in this version.';
    case 'restricted':
      return 'The bank partner has restricted this account. Follow the instructions provided by the partner.';
    case 'closed':
      return 'This account is closed. Contact the bank partner about any remaining balance.';
  }
}

export function MoneyAccount({ session }: { session: Session }) {
  const [account, setAccount] = useState<MoneyAccountStatus | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    setAccount(null);
    setError('');
    setLoading(true);
    void api<unknown>('/api/money/account', session, { signal: controller.signal }).then(result => {
      if (controller.signal.aborted) return;
      if (!isMoneyAccountStatus(result)) throw new Error('The server returned an invalid savings account status.');
      setAccount(result);
      setLoading(false);
    }).catch(failure => {
      if (!controller.signal.aborted) {
        setError(errorMessage(failure));
        setLoading(false);
      }
    });
    return () => controller.abort();
  }, [session.actorId, session.token]);

  const status = account?.status;
  const active = account?.status === 'active' ? account : null;

  return <section className="money-account" aria-label="Savings and subscription payments">
    {StripeConnectPanel && ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname) &&
      <Suspense fallback={<p role="status">Loading Stripe Connect…</p>}>
        <StripeConnectPanel session={session} />
      </Suspense>}
    <div className="money-hero">
      <div className="money-hero-copy">
        <a className="money-back-link" href="/">← Back to workspace</a>
        <p className="money-eyebrow">SAVINGS ACCOUNT · PARTNER SETUP REQUIRED</p>
        <h2>Plan for deposits, interest, and subscriptions.</h2>
        <p>When available, you’ll be able to fund an account through the bank partner, see posted interest, and decide how subscription payments use your available balance.</p>
      </div>
      <div className="money-account-card">
        <div className="money-account-card-heading">
          <span>ACCOUNT STATUS</span>
          <span className={`money-status-pill${active ? ' is-active' : ''}`}>
            {loading ? 'Checking…' : status ? statusLabel(status) : 'Unavailable'}
          </span>
        </div>
        {active ? <div className="money-balance">
          <span>Available balance</span>
          <strong>{usd(active.availableCents)}</strong>
        </div> : <div className="money-empty-balance">
          <span>Available balance</span>
          <strong>{loading ? 'Checking account…' : status === 'not_configured' ? 'Not connected' : 'Not available'}</strong>
        </div>}
        <p className="money-account-description" role={error ? 'alert' : 'status'}>
          {error ? `Could not check account status: ${error}`
            : loading ? 'Checking with the account service…'
              : status ? statusDescription(status) : 'Account status is unavailable.'}
        </p>
        <button className="money-add-button" type="button" disabled title="Available after bank partner setup">
          <span aria-hidden="true">＋</span> Add money
        </button>
        <p className="money-secure-note">ACH funding will use the bank partner’s secure flow. Roolinx will not collect bank passwords.</p>
      </div>
    </div>

    {active && <dl className="money-account-balances">
      <div><dt>Pending transfers</dt><dd>{usd(active.pendingCents)}</dd></div>
      <div><dt>Interest posted</dt><dd>{usd(active.postedInterestCents)}</dd></div>
    </dl>}

    <div className="money-section-heading">
      <div>
        <p className="money-eyebrow">HOW FUNDING WILL WORK</p>
        <h3>Simple deposits. Clear status.</h3>
      </div>
      <p>Deposits go to your account at the bank partner—not to Roolinx.</p>
    </div>
    <div className="money-funding-grid">
      <article className="money-info-card">
        <div className="money-card-title">
          <span className="money-step">01</span>
          <div><h4>One-time ACH</h4><p>Add funds when you choose.</p></div>
        </div>
        <p>Link an external checking account through the partner’s secure flow, pick an amount, and review the arrival estimate before confirming.</p>
        <button className="money-option-button" type="button" disabled>Available after partner setup</button>
      </article>
      <article className="money-info-card">
        <div className="money-card-title">
          <span className="money-step">02</span>
          <div><h4>Scheduled deposits</h4><p>Optional recurring ACH.</p></div>
        </div>
        <p>Choose an amount and schedule only if you want to. You’ll be able to pause or cancel future deposits; nothing is automatic by default.</p>
        <button className="money-option-button" type="button" disabled>Optional · not enabled</button>
      </article>
      <article className="money-info-card money-settlement-card">
        <div className="money-card-title">
          <span className="money-step">03</span>
          <div><h4>Wait for settlement</h4><p>Pending is not spendable.</p></div>
        </div>
        <p>ACH transfers can take time and may be returned. A deposit becomes available for withdrawal or a subscription only after the partner confirms settlement.</p>
        <span className="money-settlement-tag">Partner-confirmed status</span>
      </article>
    </div>

    <div className="money-lower-grid">
      <article className="money-policy-card">
        <p className="money-eyebrow">SUBSCRIPTION PAYMENT RULE</p>
        <h3>Keep principal under your control.</h3>
        <p>Interest-only would be the default. Using principal would require an explicit choice, and pending deposits would never fund a payment.</p>
        <div className="money-policy-options">
          <div><span className="money-policy-mark">01</span><span><strong>Interest only</strong><small>Recommended default · leaves principal untouched</small></span></div>
          <div><span className="money-policy-mark">02</span><span><strong>Interest + principal</strong><small>Optional · can reduce your balance</small></span></div>
        </div>
        <span className="money-policy-footnote">Payment controls appear after a bank partner is connected.</span>
      </article>
      <article className="money-activity-card">
        <div className="money-activity-heading">
          <div><p className="money-eyebrow">ACCOUNT HISTORY</p><h3>Recent activity</h3></div>
          <span>Partner activity</span>
        </div>
        <div className="money-activity-empty">
          <span className="money-activity-icon" aria-hidden="true">↗</span>
          <strong>No activity yet</strong>
          <p>Deposits, posted interest, subscription payments, and withdrawals will appear here once an account is available.</p>
        </div>
      </article>
    </div>
  </section>;
}

function usd(cents: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);
}
