import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SiteBilling, SiteBillingAccounts } from './SiteBilling';
import * as apiModule from '../../shared/api';

const session = { actorId: 'owner-a', token: 'token-a', displayName: 'Owner', roles: [] };
const siteId = 'a'.repeat(32);
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('bundles forms once, excludes client prices and retains checkout after reserving its site ID', async () => {
  vi.spyOn(crypto, 'randomUUID').mockReturnValue('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
  const api = vi.spyOn(apiModule, 'api').mockResolvedValue({
    siteId, monthlyCents: 2700, url: 'https://checkout.stripe.com/c/pay/site',
  });
  function Fixture() {
    const [id, setId] = useState('');
    return <SiteBilling session={session} siteId={id} onSiteId={setId} contact waitlist catalog />;
  }
  render(<Fixture />);
  expect(screen.getByText('Total: $27/month per site, before applicable taxes. One fee per feature, not per block.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Purchase hosting and selected features' }));
  const link = await screen.findByRole('link', { name: 'Continue to site checkout' });
  expect(link).toHaveAttribute('href', 'https://checkout.stripe.com/c/pay/site');
  expect(api).toHaveBeenCalledWith('/api/billing/site', session, {
    method: 'POST', body: { siteId, contact: true, waitlist: true, catalog: true, portal: false },
  });
  expect(screen.getByRole('button', { name: "Manage or cancel this site's subscription" })).toBeInTheDocument();
});

it('explains sale fees and separate provider costs only when a catalog is selected', () => {
  const view = render(<SiteBilling session={session} siteId={siteId} catalog />);
  expect(screen.getByText('Total: $19/month per site, before applicable taxes. One fee per feature, not per block.')).toBeInTheDocument();
  expect(screen.getByText(/Roolinx does not charge a fee per sale/)).toHaveTextContent(
    'Stripe processing fees for your Payment Links and AWS resource charges are separate.',
  );
  view.rerender(<SiteBilling session={session} siteId={siteId} />);
  expect(screen.queryByText(/Roolinx does not charge a fee per sale/)).not.toBeInTheDocument();
});

it('discards checkout links for a changed feature selection and reports untrusted URLs', async () => {
  const api = vi.spyOn(apiModule, 'api').mockResolvedValue({
    siteId, url: 'https://checkout.stripe.com/c/pay/site',
  });
  const view = render(<SiteBilling session={session} siteId={siteId} contact />);
  fireEvent.click(screen.getByRole('button', { name: 'Purchase hosting and selected features' }));
  await screen.findByRole('link', { name: 'Continue to site checkout' });
  view.rerender(<SiteBilling session={session} siteId={siteId} waitlist />);
  expect(screen.queryByRole('link', { name: 'Continue to site checkout' })).not.toBeInTheDocument();
  api.mockResolvedValue({ siteId, url: 'https://checkout.stripe.com.evil.example/pay' });
  fireEvent.click(screen.getByRole('button', { name: 'Purchase hosting and selected features' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('invalid Stripe billing link');
});

it('does not expose a late billing response after switching accounts', async () => {
  let finish: (value: unknown) => void = () => {};
  vi.spyOn(apiModule, 'api').mockReturnValue(new Promise(resolve => { finish = resolve; }));
  const view = render(<SiteBilling session={session} siteId={siteId} />);
  fireEvent.click(screen.getByRole('button', { name: 'Purchase hosting and selected features' }));
  view.rerender(<SiteBilling session={{ ...session, actorId: 'owner-b', token: 'token-b' }} siteId={siteId} />);
  finish({ siteId, url: 'https://checkout.stripe.com/c/pay/old-owner' });
  await waitFor(() => expect(screen.queryByRole('link', { name: 'Continue to site checkout' })).not.toBeInTheDocument());
});

it('lists billing accounts for recovery and cancellation after resource cleanup', async () => {
  const portalURL = 'https://billing.stripe.com/p/session/site';
  const api = vi.spyOn(apiModule, 'api')
    .mockResolvedValueOnce([{ siteId, monthlyCents: 1400, contact: true, waitlist: false, catalog: false }])
    .mockResolvedValueOnce({ siteId, url: portalURL });
  const resume = vi.fn();
  render(<SiteBillingAccounts session={session} onResume={resume} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Resume this billing site' }));
  expect(resume).toHaveBeenCalledWith(siteId);
  fireEvent.click(screen.getByRole('button', { name: "Manage or cancel this site's subscription" }));
  expect(await screen.findByRole('link', { name: 'Continue to site billing portal' })).toHaveAttribute('href', portalURL);
  expect(api).toHaveBeenLastCalledWith('/api/billing/site', session, {
    method: 'POST', body: { siteId, contact: false, waitlist: false, catalog: false, portal: true },
  });
});
