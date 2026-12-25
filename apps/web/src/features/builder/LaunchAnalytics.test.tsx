import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import * as apiModule from '../../shared/api';
import { LaunchAnalytics, waitlistCsv } from './LaunchAnalytics';
import { LaunchSubmissions } from './LaunchSubmissions';
import { LaunchWorkspace } from './LaunchWorkspace';

const session = { actorId: 'owner', token: 'test-token' };
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('imports a saved submission into site CRM without changing the lead or its follow-up', async () => {
  const lead = { id: 'lead', formId: 'form', kind: 'contact', name: 'Visitor', email: 'lead@example.org',
    message: 'Question', createdAt: '2026-08-15T00:00:00Z', followUp: { status: 'contacted', note: 'Already replied.' } };
  const request = vi.spyOn(apiModule, 'api').mockImplementation(async (_path, _session, options) => options?.method === 'POST'
    ? { id: 'customer', tenantId: 'tenant', name: lead.name, email: lead.email, status: 'new', note: '',
      createdAt: lead.createdAt, updatedAt: lead.createdAt }
    : [lead]);
  render(<LaunchSubmissions deploymentId="site" session={session} onClearFilter={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Add Visitor to site CRM' }));
  expect(await screen.findByRole('status')).toHaveTextContent('Added to site CRM. The submission and follow-up are unchanged.');
  expect(request).toHaveBeenLastCalledWith('/api/deployments/site/crm/customers', session, {
    method: 'POST', body: { name: 'Visitor', email: 'lead@example.org' },
  });
  expect(screen.getByText('Question')).toBeVisible();
  fireEvent.click(screen.getByText('Follow-up: Contacted'));
  expect(screen.getByRole('textbox', { name: /Private note/ })).toHaveValue('Already replied.');
  expect(screen.getByRole('button', { name: 'Add Visitor to site CRM' })).toBeDisabled();
  expect(request.mock.calls.filter(([, , options]) => options?.method === 'PATCH' || options?.method === 'DELETE')).toHaveLength(0);
});

it.each(['CRM is disabled', 'Customer already exists'])('shows CRM import failure: %s', async message => {
  const lead = { id: 'lead', formId: 'form', kind: 'contact', name: 'Visitor', email: 'lead@example.org',
    message: 'Question', createdAt: '2026-08-15T00:00:00Z' };
  const request = vi.spyOn(apiModule, 'api').mockImplementation(async (_path, _session, options) => {
    if (options?.method === 'POST') throw new apiModule.ApiError(message, 409);
    return [lead];
  });
  render(<LaunchSubmissions deploymentId="site" session={session} onClearFilter={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Add Visitor to site CRM' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(message);
  expect(screen.getByText('Question')).toBeVisible();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Add Visitor to site CRM' })).toBeEnabled());
  expect(request.mock.calls.filter(([, , options]) => options?.method === 'PATCH' || options?.method === 'DELETE')).toHaveLength(0);
});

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
  fireEvent.click(await screen.findByText('30-day analytics'));
  await screen.findByRole('heading', { name: /Daily trends/ });
  expect(screen.getByText('Scale: 0–4')).toBeVisible();
  expect(screen.getByText('Scale: 0–2')).toBeVisible();
  expect(screen.getByText('7 redirect clicks · 3 contact submissions · 1 signup · 5 views · 20.0% waitlist conversion')).toBeVisible();
  const breakdown = screen.getByText('Campaign breakdown');
  fireEvent.click(breakdown);
  const table = within(breakdown.parentElement!);
  const campaign = table.getByRole('rowheader', { name: 'newsletter / launch' }).closest('tr')!;
  expect(within(campaign).getAllByRole('cell').map(cell => cell.textContent)).toEqual(['7', '5', '3', '1', '20.0%']);
  const untagged = table.getByRole('rowheader', { name: 'Unattributed' }).closest('tr')!;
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
  fireEvent.click(await screen.findByText('30-day analytics'));
  expect(await screen.findByText('0 redirect clicks · 1 contact submission · 0 signups · 0 views · — waitlist conversion')).toBeVisible();
  expect(screen.queryByText(/No launch analytics recorded/)).not.toBeInTheDocument();
});

it('compares seven UTC days and drills into saved leads for the matching campaign and dates', async () => {
  const lead = (name: string, createdAt: string, campaign?: string) => ({
    id: name, formId: 'form', kind: 'waitlist', name, email: 'lead@example.org', message: '', createdAt, campaign,
  });
  vi.spyOn(apiModule, 'api').mockImplementation(async path => {
    if (path.endsWith('/analytics')) return {
      today: '2026-08-15',
      days: {
        '2026-08-16': { 'newsletter/launch': { views: 50, signups: 10 } },
        '2026-08-15': {
          'newsletter/launch': { views: 3, signups: 1, contacts: 1 }, '/': { views: 0, signups: 1 },
          '_other': { views: 4, signups: 1 },
        },
        '2026-08-09': { 'newsletter/launch': { views: 7, signups: 0 } },
        '2026-08-08': { 'newsletter/launch': { views: 50, signups: 10 } },
      },
    };
    if (path.endsWith('/submissions')) return [
      lead('First UTC day', '2026-08-08T17:00:00-07:00', 'newsletter/launch'),
      lead('Last UTC day', '2026-08-15T23:59:59.999999999Z', 'newsletter/launch'),
      lead('Too early', '2026-08-08T23:59:59Z', 'newsletter/launch'),
      lead('Too late', '2026-08-16T00:00:00Z', 'newsletter/launch'),
      lead('Direct signup', '2026-08-15T15:00:00Z'),
    ];
    if (path.endsWith('/submissions/email')) return { enabled: false };
    throw new Error(`Unexpected request: ${path}`);
  });
  render(<LaunchWorkspace deploymentId="site" session={session} hasLeads />);
  const comparison = within(await screen.findByRole('table', { name: 'Campaign comparison' }));
  const cells = (name: RegExp) => within(comparison.getByRole('row', { name })).getAllByRole('cell').map(cell => cell.textContent);
  expect(cells(/newsletter \/ launch/)).toEqual(['10', '2', '20.0%']);
  expect(cells(/Unattributed/)).toEqual(['0', '1', '—']);
  expect(cells(/Other campaigns/)).toEqual(['4', '1', '25.0%']);
  expect(comparison.queryByRole('button', { name: /Other campaigns/ })).not.toBeInTheDocument();
  expect(screen.getByText('28.6%')).toBeVisible();

  fireEvent.click(comparison.getByRole('button', { name: 'View leads for newsletter / launch' }));
  expect(screen.getByRole('tab', { name: 'Leads' })).toHaveFocus();
  expect(await screen.findByText('First UTC day')).toBeVisible();
  expect(screen.getByText('Last UTC day')).toBeVisible();
  expect(screen.queryByText('Too early')).not.toBeInTheDocument();
  expect(screen.queryByText('Too late')).not.toBeInTheDocument();
  expect(screen.queryByText('Direct signup')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Export filtered waitlist CSV' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Show all submissions' }));
  expect(screen.getByText('Too early')).toBeVisible();
  fireEvent.click(screen.getByRole('tab', { name: 'Analytics' }));
  fireEvent.click(comparison.getByRole('button', { name: 'View leads for Unattributed' }));
  expect(screen.getByText('Direct signup')).toBeVisible();
  expect(screen.queryByText('First UTC day')).not.toBeInTheDocument();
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
  fireEvent.click(await screen.findByText('30-day analytics'));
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

it('edits a legacy lead without losing its draft when a save fails', async () => {
  const lead = { id: 'lead', formId: 'form', kind: 'contact', name: 'Visitor', email: 'lead@example.org', message: 'Question', createdAt: '2026-08-15T00:00:00Z' };
  const request = vi.spyOn(apiModule, 'api')
    .mockResolvedValueOnce([lead])
    .mockRejectedValueOnce(new Error('Unable to save'))
    .mockResolvedValueOnce({ ...lead, followUp: { status: 'contacted', note: 'Sent a reply.' } });
  render(<LaunchSubmissions deploymentId="site" session={session} onClearFilter={() => {}} />);
  fireEvent.click(await screen.findByText('Follow-up: New'));
  const status = screen.getByRole('combobox', { name: 'Status' });
  const note = screen.getByRole('textbox', { name: /Private note/ });
  const save = screen.getByRole('button', { name: 'Save follow-up' });
  expect(status).toHaveValue('new');
  fireEvent.change(status, { target: { value: 'contacted' } });
  fireEvent.change(note, { target: { value: 'Sent a reply.' } });
  fireEvent.click(save);
  expect(await screen.findByRole('alert')).toHaveTextContent('Unable to save');
  expect(note).toHaveValue('Sent a reply.');
  expect(screen.getByText('Follow-up: New')).toBeVisible();
  fireEvent.click(save);
  expect(await screen.findByText('Follow-up saved.')).toBeVisible();
  expect(screen.getByText('Follow-up: Contacted')).toBeVisible();
  expect(request).toHaveBeenLastCalledWith('/api/deployments/site/submissions/lead', session,
    { method: 'PATCH', body: { status: 'contacted', note: 'Sent a reply.' } });
});
