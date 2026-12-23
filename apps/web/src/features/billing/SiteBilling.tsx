import { useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '../../shared/api';
import type { Session } from '../../shared/types';

export function SiteBilling({ session, siteId, contact = false, waitlist = false, catalog = false,
  portalOnly = false, canPurchase = true, onSiteId }: {
  session: Session; siteId: string; contact?: boolean; waitlist?: boolean; catalog?: boolean;
  portalOnly?: boolean; canPurchase?: boolean; onSiteId?: (id: string) => void;
}) {
  const [pending, setPending] = useState(false);
  const [link, setLink] = useState<{ url: string; portal: boolean } | null>(null);
  const [error, setError] = useState('');
  const generation = useRef(0);
  const requestedSite = useRef(siteId);
  useEffect(() => {
    generation.current++;
    setLink(null);
    setError('');
    setPending(false);
    return () => { generation.current++; };
  }, [session.actorId, session.token, contact, waitlist, catalog]);
  useEffect(() => {
    if (siteId === requestedSite.current) return;
    requestedSite.current = siteId;
    generation.current++;
    setLink(null);
    setError('');
    setPending(false);
  }, [siteId]);
  const total = 9 + (contact && waitlist ? 8 : contact || waitlist ? 5 : 0) + (catalog ? 10 : 0);

  async function checkout(portal: boolean) {
    if (pending || !canPurchase) return;
    const version = generation.current;
    setPending(true);
    setError('');
    setLink(null);
    try {
      const billingSite = siteId || crypto.randomUUID().replaceAll('-', '');
      requestedSite.current = billingSite;
      if (!siteId && onSiteId) onSiteId(billingSite);
      const result = await api<unknown>('/api/billing/site', session, {
        method: 'POST', body: { siteId: billingSite, contact, waitlist, catalog, portal },
      });
      if (version !== generation.current) return;
      if (!result || typeof result !== 'object' || !('url' in result) || typeof result.url !== 'string' ||
        !('siteId' in result) || result.siteId !== billingSite) {
        throw new Error('The server returned an invalid site billing response.');
      }
      const url = new URL(result.url);
      if (url.protocol !== 'https:' || url.host !== (portal ? 'billing.stripe.com' : 'checkout.stripe.com') || url.username || url.password) {
        throw new Error('The server returned an invalid Stripe billing link.');
      }
      setLink({ url: result.url, portal });
    } catch (failure) {
      if (version === generation.current) setError(errorMessage(failure));
    } finally {
      if (version === generation.current) setPending(false);
    }

  }

  return <section aria-label="Site feature billing">
    {!portalOnly && <>
      <h4>Pay for this site, not your account</h4>
      <ul>
        <li>Hosting: $9/month</li>
        {contact && waitlist ? <li>Contact + waitlist bundle: $8/month</li> : <>
          {contact && <li>Contact forms: $5/month</li>}
          {waitlist && <li>Waitlist forms: $5/month</li>}
        </>}
        {catalog && <li>Product catalog: $10/month</li>}
      </ul>
      <p>Total: ${total}/month per site, before applicable taxes. One fee per feature, not per block.</p>
      {catalog && <p>Roolinx does not charge a fee per sale. Stripe processing fees for your Payment Links
        and AWS resource charges are separate.</p>}
      <p>The subscription starts when you complete checkout, before AWS provisioning.
        A failed or unused deployment does not automatically cancel billing.</p>
      <p>Forms share a 1,000-entry inbox and accept up to 30 submissions per minute per form.
        Catalogs support up to 20 products. Select features before checkout. Save your builder draft after preparing checkout,
        then return and load it to publish; returning from Stripe does not itself grant payment access.</p>
      <p>Package changes and migration of older sites require operator review. Deleting resources does not cancel the
        subscription; cancel it in this site's billing portal too. Cancellation does not automatically delete AWS resources.</p>
      <button type="button" disabled={pending || !canPurchase} onClick={() => void checkout(false)}>
        {pending ? 'Preparing site billing...' : 'Purchase hosting and selected features'}
      </button>
      {!canPurchase && <p>Your organization administrator must purchase these features.</p>}
    </>}
    {siteId && <button type="button" disabled={pending || !canPurchase} onClick={() => void checkout(true)}>Manage or cancel this site's subscription</button>}
    {link && <p><a className="app-action-link" href={link.url} rel="noreferrer">{link.portal ? 'Continue to site billing portal' : 'Continue to site checkout'}</a></p>}
    {error && <p role="alert">{error}</p>}
  </section>;
}

type BillingSite = { siteId: string; monthlyCents: number; contact: boolean; waitlist: boolean; catalog: boolean };

export function SiteBillingAccounts({ session, onResume }: { session: Session; onResume: (id: string) => void }) {
  const [sites, setSites] = useState<BillingSite[]>([]);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setSites([]);
    setError('');
    void api<unknown>('/api/billing/site', session, { signal: controller.signal }).then(result => {
      if (controller.signal.aborted) return;
      if (!Array.isArray(result) || !result.every(site => site && typeof site === 'object' &&
        typeof site.siteId === 'string' && /^[a-f0-9]{32}$/.test(site.siteId) &&
        Number.isSafeInteger(site.monthlyCents) && site.monthlyCents >= 900 &&
        ['contact', 'waitlist', 'catalog'].every(key => typeof site[key] === 'boolean'))) {
        throw new Error('The server returned an invalid site billing list.');
      }
      setSites(result);
    }).catch(failure => {
      if (!controller.signal.aborted) setError(errorMessage(failure));
    });
    return () => controller.abort();
  }, [session.actorId, session.token, revision]);
  return <section aria-label="Your site subscriptions">
    <h3>Your site billing accounts</h3>
    <p>Billing accounts remain here after resource deletion so you can cancel subscriptions.
      Resume a purchased site using its saved draft or reconstruct its design; paid features remain tied to that site ID.</p>
    <button type="button" onClick={() => setRevision(value => value + 1)}>Refresh site billing accounts</button>
    <ul>{sites.map(site => <li key={site.siteId}>
      <span>Site {site.siteId}: ${(site.monthlyCents / 100).toFixed(2)}/month
        {site.contact && ' · contact'}{site.waitlist && ' · waitlist'}{site.catalog && ' · catalog'}</span>
      <button type="button" onClick={() => onResume(site.siteId)}>Resume this billing site</button>
      <SiteBilling session={session} siteId={site.siteId} portalOnly />
    </li>)}</ul>
    {error && <p role="alert">{error}</p>}
  </section>;
}
