import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CRM } from './CRM';
import * as apiModule from '../../shared/api';
import { App } from '../../app/App';

const session = { token: 'access-token', actorId: 'owner' };
const customer = {
  id: 'customer-1', tenantId: 'org-1', name: 'Ada Lovelace', email: 'ada@example.com',
  status: 'new', note: '', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
};
const page = (overrides: object = {}) => ({ enabled: true, canToggle: true, customers: [customer], nextCursor: '', ...overrides });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

it('explains disabled CRM and allows a manager to enable it without losing records', async () => {
  let enabled = false;
  const api = vi.spyOn(apiModule, 'api').mockImplementation(async (_path, _session, options) => {
    if (options?.method === 'PUT') {
      enabled = true;
      return page({ customers: [] });
    }
    return enabled ? page() : { enabled: false, canToggle: true, customers: [], nextCursor: '' };
  });
  render(<CRM basePath="/api/crm" session={session} title="Customer CRM" description="Platform customers."
    canManage allowTenantId />);
  expect(await screen.findByText('Customer records are preserved. Enable CRM to view and manage them again.')).toBeVisible();
  expect(screen.queryByRole('heading', { name: 'Ada Lovelace' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Enable CRM' }));
  expect(await screen.findByText('Ada Lovelace')).toBeVisible();
  expect(api).toHaveBeenCalledWith('/api/crm', session, { method: 'PUT', body: { enabled: true } });
  expect(api.mock.calls.filter(([path, , options]) => path === '/api/crm' && !options?.method)).toHaveLength(2);
  expect(screen.getByLabelText('Organization tenant ID')).toBeRequired();
});

it('uses server cursors for next and previous pages and resets cursor when filtering by status', async () => {
  const api = vi.spyOn(apiModule, 'api').mockImplementation(async path => {
    if (path === '/api/crm') return page({ nextCursor: 'cursor-2' });
    if (path === '/api/crm?cursor=cursor-2') return page({ customers: [{ ...customer, id: 'customer-2', name: 'Grace Hopper' }], nextCursor: 'cursor-3' });
    if (path === '/api/crm?status=active') return page({ customers: [{ ...customer, status: 'active' }] });
    throw new Error(`Unexpected CRM route ${path}`);
  });
  render(<CRM basePath="/api/crm" session={session} title="Customer CRM" description="Platform customers."
    canManage />);
  expect(await screen.findByText('Ada Lovelace')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(await screen.findByText('Grace Hopper')).toBeVisible();
  expect(screen.getByText('Page 2')).toBeVisible();
  await waitFor(() => expect(api).toHaveBeenCalledWith('/api/crm?cursor=cursor-2', session, expect.anything()));
  fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
  expect(await screen.findByText('Ada Lovelace')).toBeVisible();
  expect(screen.getByText('Page 1')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Filter by status'), { target: { value: 'active' } });
  expect(await screen.findByText('Page 1')).toBeVisible();
  expect(screen.getByLabelText('Filter by status')).toHaveValue('active');
  await waitFor(() => expect(api).toHaveBeenCalledWith('/api/crm?status=active', session, expect.anything()));
});

it('cannot request the next cursor twice while the page is loading', async () => {
  let resolvePage: (value: unknown) => void = () => {};
  const pending = new Promise(resolve => { resolvePage = resolve; });
  const api = vi.spyOn(apiModule, 'api').mockImplementation(async path =>
    path === '/api/crm' ? page({ nextCursor: 'cursor-2' }) : pending);
  render(<CRM basePath="/api/crm" session={session} title="Customer CRM" description="Platform customers." canManage />);
  await screen.findByText('Ada Lovelace');
  const next = screen.getByRole('button', { name: 'Next' });
  act(() => {
    fireEvent.click(next);
    fireEvent.click(next);
  });
  expect(screen.getByRole('status')).toHaveTextContent('Loading CRM');
  expect(screen.queryByRole('button', { name: 'Next' })).not.toBeInTheDocument();
  expect(api.mock.calls.filter(([path]) => path === '/api/crm?cursor=cursor-2')).toHaveLength(1);
  await act(async () => { resolvePage(page({ customers: [{ ...customer, id: 'second', name: 'Grace Hopper' }] })); });
  expect(await screen.findByText('Grace Hopper')).toBeVisible();
  expect(screen.getByText('Page 2')).toBeVisible();
});

it('enforces name and note limits by Unicode code point, including supplementary characters', async () => {
  const api = vi.spyOn(apiModule, 'api').mockResolvedValue(page());
  render(<CRM basePath="/api/crm" session={session} title="Customer CRM" description="Platform customers." canManage />);
  await screen.findByText('Ada Lovelace');
  const name = screen.getByLabelText('Name');
  const note = screen.getByLabelText('Note');
  fireEvent.change(name, { target: { value: '😀'.repeat(160) } });
  expect(screen.getByRole('button', { name: 'Add customer' })).toBeEnabled();
  fireEvent.change(name, { target: { value: 'a'.repeat(161) } });
  expect(screen.getByText('Name must be at most 160 Unicode code points.')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Add customer' })).toBeDisabled();
  fireEvent.change(note, { target: { value: '😀'.repeat(1000) } });
  expect(screen.getByRole('button', { name: 'Save update' })).toBeEnabled();
  fireEvent.change(note, { target: { value: 'a'.repeat(1001) } });
  expect(screen.getByText('Note must be at most 1000 Unicode code points.')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Save update' })).toBeDisabled();
  expect(api.mock.calls.some(([, , options]) => options?.method === 'PATCH' || options?.method === 'POST')).toBe(false);
});

it('rejects unknown customer statuses instead of silently defaulting to new', async () => {
  vi.spyOn(apiModule, 'api').mockResolvedValue(page({ customers: [{ ...customer, status: 'unexpected' }] }));
  render(<CRM basePath="/api/crm" session={session} title="Customer CRM" description="Platform customers." canManage />);
  expect(await screen.findByRole('alert')).toHaveTextContent('invalid CRM response');
  expect(screen.queryByLabelText('Customer status')).not.toBeInTheDocument();
});

it('sends status and note changes to the customer update endpoint', async () => {
  const updated = { ...customer, status: 'contacted', note: 'Follow up next week' };
  const api = vi.spyOn(apiModule, 'api').mockImplementation(async (path, _session, options) =>
    options?.method === 'PATCH' ? updated : page());
  render(<CRM basePath="/api/crm" session={session} title="Customer CRM" description="Platform customers."
    canManage />);
  await screen.findByText('Ada Lovelace');
  fireEvent.change(screen.getByLabelText('Customer status'), { target: { value: 'contacted' } });
  fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'Follow up next week' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save update' }));
  await waitFor(() => expect(api).toHaveBeenCalledWith('/api/crm/customers/customer-1', session, {
    method: 'PATCH', body: { status: 'contacted', note: 'Follow up next week' },
  }));
  expect(await screen.findByText('Follow up next week')).toBeVisible();
});

it('does not render CRM write controls for read-only accounts', async () => {
  vi.spyOn(apiModule, 'api').mockResolvedValue(page());
  render(<CRM basePath="/api/crm" session={session} title="Customer CRM" description="Platform customers."
    canManage={false} />);
  expect(await screen.findByText('Ada Lovelace')).toBeVisible();
  expect(screen.queryByRole('button', { name: /Disable CRM|Enable CRM|Add customer|Save update|Delete/ })).not.toBeInTheDocument();
  expect(screen.queryByLabelText('Note')).not.toBeInTheDocument();
});

it('opens a site CRM from its deployment route and uses the site-specific API', async () => {
  const siteId = 'a'.repeat(32);
  const sitePath = `/api/deployments/${siteId}/crm`;
  const api = vi.spyOn(apiModule, 'api').mockImplementation(async path => {
    if (path === '/api/deployment-access') return {
      role: 'platform_owner', subscribed: true, paymentRequired: false, canList: true, canCreate: true, canDelete: true,
    };
    if (path === '/api/deployments') return [{ id: siteId, name: 'Cafe', region: 'us-west-2', status: 'ready' }];
    if (path === sitePath) return page();
    throw new Error(`Unexpected route ${path}`);
  });
  window.history.replaceState(null, '', `/deployments/${siteId}/crm`);
  render(<App authenticatedSession={session} />);
  expect(await screen.findByText('Ada Lovelace')).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Site CRM' })).toBeVisible();
  expect(screen.getByRole('link', { name: 'Back to launch analytics' })).toHaveAttribute('href', `/deployments/${siteId}/launch`);
  await waitFor(() => expect(api).toHaveBeenCalledWith(sitePath, session, expect.anything()));
});

it('adds the platform CRM to workspace navigation and opens its API route', async () => {
  const api = vi.spyOn(apiModule, 'api').mockImplementation(async path => {
    if (path === '/api/deployment-access') return {
      role: 'customer_admin', subscribed: true, paymentRequired: false, canList: true, canCreate: false, canDelete: true,
    };
    if (path === '/api/deployments') return [];
    if (path === '/api/crm') return page();
    throw new Error(`Unexpected route ${path}`);
  });
  window.history.replaceState(null, '', '/crm');
  render(<App authenticatedSession={session} />);
  expect(await screen.findByText('Ada Lovelace')).toBeVisible();
  expect(screen.getByRole('link', { name: 'CRM' })).toHaveAttribute('aria-current', 'page');
  await waitFor(() => expect(api).toHaveBeenCalledWith('/api/crm', session, expect.anything()));
});
