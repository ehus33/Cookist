import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import * as apiModule from '../../shared/api';
import { LaunchAnalytics, waitlistCsv } from './LaunchAnalytics';

const session = { actorId: 'owner', token: 'test-token' };
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('shows daily and campaign conversion for the reporting window', async () => {
  vi.spyOn(apiModule, 'api').mockResolvedValue({
    today: '2026-08-15',
    days: {
      '2026-08-15': { 'newsletter/launch': { views: 4, signups: 1, clicks: 7, contacts: 3 }, '/': { views: 0, signups: 1 } },
      '2026-08-14': { 'newsletter/launch': { views: 1, signups: 0 } },
      '2026-07-16': { 'newsletter/launch': { views: 20, signups: 0 } },
    },
  });
  render(<LaunchAnalytics deploymentId="site" session={session} />);
  expect(screen.getByRole('status')).toHaveTextContent('Loading launch analytics');
  await screen.findByRole('heading', { name: /Daily trends/ });
  expect(screen.getByText('Scale: 0–4')).toBeVisible();
  expect(screen.getByText('Scale: 0–2')).toBeVisible();
  expect(screen.getByText('7 redirect clicks · 3 contact submissions · 1 signup · 5 views · 20.0% waitlist conversion')).toBeVisible();
  fireEvent.click(screen.getByText('Campaign breakdown'));
  const campaign = screen.getByRole('rowheader', { name: 'newsletter / launch' }).closest('tr')!;
  expect(within(campaign).getAllByRole('cell').map(cell => cell.textContent)).toEqual(['7', '5', '3', '1', '20.0%']);
  const untagged = screen.getByRole('rowheader', { name: 'Untagged' }).closest('tr')!;
  expect(within(untagged).getAllByRole('cell').map(cell => cell.textContent)).toEqual(['0', '0', '0', '1', '—']);
  expect(screen.getByText('40.0%')).toBeInTheDocument();
  fireEvent.click(screen.getByText('Daily activity'));
  expect(screen.getByRole('rowheader', { name: '2026-07-17' })).toBeInTheDocument();
  expect(screen.queryByRole('rowheader', { name: '2026-07-16' })).not.toBeInTheDocument();
});

it('shows contact-only activity without treating an inquiry as a waitlist signup', async () => {
  vi.spyOn(apiModule, 'api').mockResolvedValue({
    today: '2026-08-15',
    days: { '2026-08-15': { 'partner/launch': { views: 0, signups: 0, contacts: 1 } } },
  });
  render(<LaunchAnalytics deploymentId="site" session={session} />);
  expect(await screen.findByText('0 redirect clicks · 1 contact submission · 0 signups · 0 views · — waitlist conversion')).toBeVisible();
  expect(screen.queryByText(/No launch analytics recorded/)).not.toBeInTheDocument();
});

it('builds a tagged link from the published URL and leaves it selectable if clipboard access fails', async () => {
  vi.spyOn(apiModule, 'api').mockResolvedValue({ today: '2026-08-15', days: {} });
  const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Permission denied'));
  const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  try {
    render(<LaunchAnalytics deploymentId="site" session={session} siteUrl="https://startup.cloudfront.net" />);
    const copy = await screen.findByRole('button', { name: 'Copy campaign link' });
    const source = screen.getByLabelText('UTM source');
    fireEvent.change(source, { target: { value: 'bad tag' } });
    expect(copy).toBeDisabled();
    fireEvent.change(source, { target: { value: 'Partner_One' } });
    const expected = 'https://startup.cloudfront.net/?utm_source=partner_one&utm_campaign=launch';
    const link = screen.getByRole('textbox', { name: 'Campaign link' });
    expect(link).toHaveValue(expected);
    fireEvent.click(copy);
    expect(await screen.findByText('Campaign link copied.')).toBeVisible();
    expect(writeText).toHaveBeenCalledWith(expected);
    fireEvent.click(copy);
    expect(await screen.findByRole('alert')).toHaveTextContent('Select and copy');
    expect(link).toHaveValue(expected);
  } finally {
    if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
    else Reflect.deleteProperty(navigator, 'clipboard');
  }
});

it('shows report errors independently and lets operators retry to an empty report', async () => {
  const api = vi.spyOn(apiModule, 'api')
    .mockResolvedValueOnce({ today: '2026-08-15', days: { '2026-08-15': { '/': { views: -1, signups: 0 } } } })
    .mockResolvedValueOnce({ today: '2026-08-15', days: {} });
  render(<LaunchAnalytics deploymentId="site" session={session} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('invalid launch analytics');
  fireEvent.click(screen.getByRole('button', { name: 'Refresh analytics' }));
  expect(await screen.findByText(/No launch analytics recorded/)).toBeInTheDocument();
  expect(api).toHaveBeenLastCalledWith('/api/deployments/site/submissions/analytics', session, expect.objectContaining({ signal: expect.anything() }));
});

it('creates a tracked link even after the deployment already has traffic', async () => {
  const url = 'https://portal.example/go/site/0123456789ab';
  const api = vi.spyOn(apiModule, 'api').mockResolvedValueOnce({
    today: '2026-08-15',
    days: { '2026-08-15': { '/': { views: 2, signups: 0 } } },
    campaignLinks: { canCreate: true, links: [] },
  }).mockResolvedValueOnce({
    canCreate: true, links: [{ url, source: 'newsletter', campaign: 'launch' }],
  });
  render(<LaunchAnalytics deploymentId="site" session={session} siteUrl="https://startup.cloudfront.net" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Create tracked link' }));
  expect(await screen.findByRole('textbox', { name: 'newsletter / launch' })).toHaveValue(url);
  expect(api).toHaveBeenLastCalledWith('/api/deployments/site/submissions/campaign-links', session, {
    method: 'POST', body: { source: 'newsletter', campaign: 'launch' },
  });
});

it('exports only waitlist entries and protects cells from spreadsheet formulas', () => {
  const lead = { kind: 'waitlist', name: '  =SUM(1,2)', email: '+visitor@example.org', createdAt: '2026-08-15', campaign: 'newsletter/launch' };
  expect(waitlistCsv([lead, { ...lead, name: 'Lynn, "L"', campaign: undefined }, { ...lead, kind: 'contact' }])).toBe(
    `"Name","Email","Submitted at (UTC)","UTM source","UTM campaign"\r\n` +
    `"\'  =SUM(1,2)","\'+visitor@example.org","2026-08-15","newsletter","launch"\r\n` +
    `"Lynn, ""L""","\'+visitor@example.org","2026-08-15","",""\r\n`,
  );
});
