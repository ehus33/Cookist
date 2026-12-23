import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App } from './App';
import { SampleSite } from '../features/builder/SampleSite';
import { demoDraftKey, demoHandoffKey, readPortableDesign, siteStarters } from '../features/builder/siteStarters';
import * as apiModule from '../shared/api';
import { defaultDynamicCollection } from '../features/builder/dynamicApps';
import type { ReactSite } from '../features/builder/reactSite';

vi.mock('../features/builder/ReactSiteEditor', () => ({
  default: ({ site, onChange }: { site: ReactSite; onChange: (site: ReactSite) => void }) =>
    <textarea aria-label="App.tsx editor" value={site.source} onChange={event => onChange({ ...site, source: event.target.value })} />,
}));

const session = { token: 'test-token', actorId: 'owner' };
const ownerAccess = { role: 'platform_owner', subscribed: true, paymentRequired: false, canList: true, canCreate: true, canDelete: true };

it('rejects portable connected elements rather than silently dropping their configuration', () => {
  const design = { ...siteStarters[0].design, blocks: [{ ...siteStarters[0].design.blocks[0], type: 'data-list', collection: 'requests' }] };
  expect(() => readPortableDesign(JSON.stringify(design))).toThrow('Editable copies do not support connected data');
});
beforeEach(() => {
  const entries = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => entries.set(key, value),
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.sessionStorage.removeItem(demoHandoffKey);
  window.history.replaceState(null, '', '/');
});

it('keeps edits to the public sample in the browser and restores them in a new private draft', async () => {
  const demo = render(<SampleSite />);
  fireEvent.click(screen.getByRole('button', { name: 'Contractor' }));
  fireEvent.click(screen.getByRole('button', { name: 'Edit element 1' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Element text' }), { target: { value: 'Harbor Repairs' } });
  fireEvent.click(screen.getByRole('button', { name: 'Phone preview' }));
  expect(screen.getByRole('button', { name: 'Phone preview' })).toHaveAttribute('aria-pressed', 'true');
  demo.unmount();
  render(<SampleSite />);
  expect(screen.getByRole('heading', { name: 'Harbor Repairs' })).toBeVisible();
  cleanup();

  window.sessionStorage.setItem(demoHandoffKey, window.localStorage.getItem(demoDraftKey)!);
  const api = vi.spyOn(apiModule, 'api').mockImplementation(async (path, _session, options) => {
    if (path === '/api/deployment-access') return { ...ownerAccess, billingModel: 'site-features', role: 'customer_admin' };
    if (path === '/api/deployments' && !options?.method) return [];
    if (path === '/api/billing/site' && !options?.method) return [];
    throw new Error(`Unexpected request: ${path}`);
  });
  render(<App authenticatedSession={session} />);
  expect(await screen.findByRole('heading', { name: 'Harbor Repairs' })).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Request a quote' })).toBeVisible();
  expect(screen.getByText(/\$14\/month per site/)).toBeVisible();
  expect(screen.getByText(/AWS bills separately/)).toBeVisible();
  expect(window.sessionStorage.getItem(demoHandoffKey)).toBeNull();
  expect(api.mock.calls.every(([, , options]) => !options?.method || options.method === 'GET')).toBe(true);
});

it('opens an imported handoff as a separate draft and requests feedback only for the opted-in link', async () => {
  const route = '/api/builder-draft/preview';
  const url = `https://roolinx.example/preview/${'a'.repeat(64)}/${'b'.repeat(64)}`;
  const api = vi.spyOn(apiModule, 'api').mockImplementation(async (path, _session, options) => {
    if (path === '/api/deployment-access') return ownerAccess;
    if (path === '/api/deployments' && !options?.method) return [];
    if (path === `${route}?review=1` && options?.method === 'PUT') return { url, expiresAt: '2027-01-03T00:00:00Z' };
    if (path === route && !options?.method) return { comments: ['Menu looks ready'], approved: true };
    throw new Error(`Unexpected request: ${path}`);
  });
  render(<App authenticatedSession={session} />);
  fireEvent.click(await screen.findByText('Start from an industry starter or editable copy'));
  const file = new File([], 'site.json', { type: 'application/json' });
  Object.defineProperty(file, 'text', { value: async () => JSON.stringify({
    ...siteStarters[0].design, billingSiteId: 'a'.repeat(32), draftDeploymentId: 'b'.repeat(32),
  }) });
  fireEvent.change(screen.getByLabelText('Import editable copy'), { target: { files: [file] } });
  expect(await screen.findByRole('heading', { name: 'Create a Terraform deployment' })).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Sample menu' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Create client review link' }));
  expect(await screen.findByRole('link', { name: 'Open draft preview' })).toHaveAttribute('href', url);
  const request = api.mock.calls.find(([path]) => path === `${route}?review=1`);
  expect(request?.[2]?.body).not.toHaveProperty('billingSiteId');
  expect(request?.[2]?.body).not.toHaveProperty('draftDeploymentId');
  expect(api.mock.calls.some(([path]) => path === route)).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Check client feedback' }));
  expect(await screen.findByText('Menu looks ready')).toBeVisible();
  expect(screen.getByText('This snapshot was approved by a link holder.')).toBeVisible();
});

it('reviews an AI launch plan and opens an editable draft without publishing', async () => {
  const path = '/api/builder-draft/company-agents';
  const draft = {
    name: 'Coffee Cart', region: 'us-west-2', template: 'builder', style: 'warm', businessName: 'Coffee Cart', listTitle: 'Services', items: '',
    blocks: [
      { id: 'company-1', type: 'heading', text: 'Morning coffee', url: '', alt: '', align: 'left', size: 'large' },
      { id: 'company-2', type: 'text', text: 'Coffee for commuters', url: '', alt: '', align: 'left', size: 'medium' },
    ],
  };
  const api = vi.spyOn(apiModule, 'api').mockImplementation(async (request, _session, options) => {
    if (request === '/api/deployment-access') return { ...ownerAccess, canUseCompanyAgents: true };
    if (request === '/api/deployments' && !options?.method) return [];
    if (request === path && options?.method === 'POST') {
      return { draft, plan: ['Interview commuters', 'Run a pilot', 'Track repeat customers'], historyId: 'revision-1' };
    }
    if (request === path) return null;
    if (request === '/api/builder-draft' && options?.method === 'PUT') return { draft: options.body };
    throw new Error(`Unexpected request: ${request}`);
  });
  render(<App authenticatedSession={session} />);
  const brief = await screen.findByRole('textbox', { name: 'Company brief' });
  fireEvent.change(brief, { target: { value: 'Coffee carts serving train stations' } });
  fireEvent.click(screen.getByRole('button', { name: 'Generate draft and plan' }));
  expect(await screen.findByText('Run a pilot')).toBeVisible();
  expect(api).toHaveBeenCalledWith(path, session, expect.objectContaining({
    method: 'POST', body: { prompt: 'Coffee carts serving train stations', historyId: '' },
  }));
  expect(screen.queryByLabelText('Deployment name')).not.toBeInTheDocument();
  const open = screen.getByRole('button', { name: 'Open draft in visual builder' });
  fireEvent.click(open);
  const name = screen.getByLabelText('Deployment name');
  expect(name).toHaveValue('Coffee Cart');
  expect(open).toBeDisabled();
  fireEvent.change(name, { target: { value: 'Station Coffee' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
  expect(await screen.findByText(/Draft saved to your account/)).toBeVisible();
  expect(api).toHaveBeenCalledWith('/api/builder-draft', session, {
    method: 'PUT', body: expect.objectContaining({ name: 'Station Coffee', blocks: draft.blocks }),
  });
  expect(api.mock.calls.some(([request, , options]) => request === '/api/deployments' && options?.method === 'POST')).toBe(false);
});

it('opens Analytics by default and loads the private inbox and email in the Leads tab', async () => {
  const id = 'a'.repeat(32);
  const path = `/deployments/${id}/launch`;
  const inbox = `/api/deployments/${id}/submissions`;
  const lead = { id: 'b'.repeat(32), formId: 'waitlist', kind: 'waitlist', name: 'Test visitor', email: 'visitor@example.test', message: '', createdAt: '2026-11-29T18:12:34Z' };
  const api = vi.spyOn(apiModule, 'api').mockImplementation(async (request, _session, options) => {
    if (request === '/api/deployment-access') return ownerAccess;
    if (request === '/api/deployments') return [{ id, name: 'Startup', region: 'us-west-2', status: 'ready', hasLeads: true }];
    if (request === `${inbox}/analytics`) return { today: '2026-11-29', days: {} };
    if (request === `${inbox}/email`) {
      if (options?.method === 'POST') return { enabled: true, recipients: 2, limit: 100, launch: 'accepted' };
      return { enabled: true, recipients: 2, limit: 100, launch: '' };
    }
    if (request === inbox) return [lead];
    if (request === `${inbox}/${lead.id}` && options?.method === 'DELETE') return { deleted: true };
    throw new Error(`Unexpected request: ${request}`);
  });
  const list = render(<App authenticatedSession={session} />);
  expect(await screen.findByRole('link', { name: 'Launch analytics for Startup' })).toHaveAttribute('href', path);
  expect(api.mock.calls.map(([request]) => request)).not.toContain(inbox);
  list.unmount();

  window.history.replaceState(null, '', path);
  render(<App authenticatedSession={session} />);
  expect(await screen.findByRole('heading', { name: 'Launch analytics for Startup' })).toBeVisible();
  expect(await screen.findByRole('table', { name: 'Campaign comparison' })).toBeVisible();
  expect(screen.getByRole('link', { name: 'Back to deployments' })).toHaveAttribute('href', '/');
  expect(screen.queryByRole('heading', { name: 'Deployments' })).not.toBeInTheDocument();
  const analytics = screen.getByRole('tab', { name: 'Analytics' });
  expect(analytics).toHaveAttribute('aria-selected', 'true');
  expect(api.mock.calls.map(([request]) => request)).not.toContain(`${inbox}/email`);
  expect(api.mock.calls.map(([request]) => request)).not.toContain(inbox);
  fireEvent.keyDown(analytics, { key: 'ArrowRight' });
  expect(screen.getByRole('tab', { name: 'Leads' })).toHaveFocus();
  expect(screen.queryByRole('region', { name: 'Launch analytics' })).not.toBeInTheDocument();
  expect(await screen.findByRole('button', { name: 'Export waitlist CSV' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Delete submission from Test visitor' }));
  expect(await screen.findByText('No submissions yet.')).toBeVisible();
  fireEvent.click(await screen.findByRole('button', { name: 'Review launch send' }));
  expect(screen.getByText(/Send the launch announcement to 2 confirmed subscribers/)).toBeVisible();
  expect(api.mock.calls.some(([, , options]) => options?.method === 'POST')).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
  expect(await screen.findByText(/provider accepted the announcement for 2/)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Review launch send' })).toBeDisabled();
});

it.each([false, true])('hides irrelevant lead tools (has leads: %s)', async hasLeads => {
  const id = 'a'.repeat(32);
  window.history.replaceState(null, '', `/deployments/${id}/launch`);
  const api = vi.spyOn(apiModule, 'api').mockImplementation(async path => {
    if (path === '/api/deployment-access') return ownerAccess;
    if (path === '/api/deployments') return [{ id, name: 'Startup', region: 'us-west-2', status: 'ready', hasLeads }];
    if (path.endsWith('/analytics')) return { today: '2026-11-29', days: {} };
    if (path.endsWith('/email')) return { enabled: false, recipients: 0, limit: 100, launch: '' };
    if (path.endsWith('/submissions')) return [];
    throw new Error(`Unexpected request: ${path}`);
  });
  render(<App authenticatedSession={session} />);
  await screen.findByRole('table', { name: 'Campaign comparison' });
  if (hasLeads) {
    fireEvent.click(screen.getByRole('tab', { name: 'Leads' }));
    expect(await screen.findByText('No submissions yet.')).toBeVisible();
    expect(api.mock.calls.some(([path]) => path.endsWith('/email'))).toBe(true);
  } else {
    expect(screen.queryByRole('tab', { name: 'Leads' })).not.toBeInTheDocument();
    expect(api.mock.calls.some(([path]) => path.endsWith('/submissions') || path.endsWith('/email'))).toBe(false);
  }
  expect(screen.queryByRole('region', { name: 'Waitlist email' })).not.toBeInTheDocument();
});

it('guides ready deployments through public verification, a test lead, and campaign links', async () => {
  const id = 'a'.repeat(32);
  const path = `/deployments/${id}/launch`;
  const check = `/api/deployments/${id}/publish-check`;
  const api = vi.spyOn(apiModule, 'api').mockImplementation(async (request, _session, options) => {
    if (request === '/api/deployment-access') return { ...ownerAccess, canConnectDomain: true };
    if (request === '/api/deployments') return [{ id, name: 'Startup', region: 'us-west-2', status: 'ready', hasLeads: true, url: 'https://startup.cloudfront.net' }];
    if (request.endsWith('/analytics')) return { today: '2026-12-07', days: {} };
    if (request === check) return options?.method === 'POST' ? { tested: true } : { hasForm: true };
    if (request === `/api/deployments/${id}/domain`) return { status: 'not_configured' };
    throw new Error(`Unexpected request: ${request}`);
  });
  const list = render(<App authenticatedSession={session} />);
  expect(await screen.findByRole('link', { name: 'First publish guide for Startup' })).toHaveAttribute('href', `${path}#first-publish`);
  list.unmount();
  window.history.replaceState(null, '', `${path}#first-publish`);
  render(<App authenticatedSession={session} />);
  const guide = within(await screen.findByRole('region', { name: 'First publish guide' }));
  const testLead = guide.getByRole('button', { name: 'Send test lead' });
  expect(testLead).toBeDisabled();
  fireEvent.click(guide.getByRole('button', { name: 'Check public page' }));
  expect(await guide.findByText('The public page returned successfully.')).toBeVisible();
  fireEvent.click(testLead);
  expect(await guide.findByText('Test lead passed form validation. No lead was saved.')).toBeVisible();
  expect(guide.getByRole('link', { name: 'Go to Campaign links' })).toHaveAttribute('href', '#campaign-links');
  expect(screen.getByRole('button', { name: 'Copy campaign link' })).toBeEnabled();
  expect(api).toHaveBeenCalledWith(check, session, { method: 'POST' });
  const domainSetup = within(screen.getByRole('region', { name: 'Connect a domain' }));
  fireEvent.click(domainSetup.getByRole('button', { name: 'Manage custom domain' }));
  expect(await domainSetup.findByRole('textbox', { name: 'Domain you already own' })).toBeVisible();
});

it('shows publish changes and requires confirmation before restoring an older version', async () => {
  const id = 'a'.repeat(32);
  const launch = `/deployments/${id}/launch`;
  const historyPath = `/api/deployments/${id}/publish-history`;
  const site = { id, name: 'Revised startup', region: 'us-west-2', status: 'ready', publishVersion: 2 };
  const history = [
    { version: 2, name: site.name, publishedAt: '2026-12-07T16:00:00Z', changes: ['Site title changed'] },
    { version: 1, name: 'Original startup', changes: ['Previous published design; original publish time unavailable'] },
  ];
  const api = vi.spyOn(apiModule, 'api').mockImplementation(async (path, _session, options) => {
    if (path === '/api/deployment-access') return ownerAccess;
    if (path === '/api/deployments') return [site];
    if (path.endsWith('/analytics')) return { today: '2026-12-07', days: {} };
    if (path === historyPath) return options?.method === 'POST' ? { ...site, status: 'running' } : history;
    throw new Error(`Unexpected request: ${path}`);
  });
  const list = render(<App authenticatedSession={session} />);
  expect(await screen.findByRole('link', { name: `Publish history for ${site.name}` })).toHaveAttribute('href', `${launch}#publish-history`);
  list.unmount();
  window.history.replaceState(null, '', `${launch}#publish-history`);
  render(<App authenticatedSession={session} />);
  const panel = within(await screen.findByRole('region', { name: 'Publish history' }));
  expect(await panel.findByText('Site title changed')).toBeVisible();
  const restore = panel.getByRole('button', { name: 'Restore version 1' });
  fireEvent.click(restore);
  expect(panel.getByRole('heading', { name: 'Restore version 1?' })).toBeVisible();
  expect(api.mock.calls.some(([, , options]) => options?.method === 'POST')).toBe(false);
  fireEvent.click(panel.getByRole('button', { name: 'Cancel' }));
  expect(restore).toBeEnabled();
  fireEvent.click(restore);
  fireEvent.click(panel.getByRole('button', { name: 'Confirm rollback' }));
  expect(await panel.findByText('Restoring version 1…')).toBeVisible();
  expect(restore).toBeDisabled();
  expect(api).toHaveBeenCalledWith(historyPath, session, {
    method: 'POST', body: { version: 1, currentVersion: 2 }, signal: expect.any(AbortSignal),
  });
});

it.each(['viewer', 'missing site'])('does not request private launch data when access is unavailable: %s', async reason => {
  const id = 'a'.repeat(32);
  window.history.replaceState(null, '', `/deployments/${id}/launch`);
  const api = vi.spyOn(apiModule, 'api').mockImplementation(async path => {
    if (path === '/api/deployment-access') return reason === 'viewer' ? { ...ownerAccess, role: 'viewer', canDelete: false } : ownerAccess;
    return reason === 'viewer' ? [{ id, name: 'Startup', region: 'us-west-2', status: 'ready' }] : [];
  });
  render(<App authenticatedSession={session} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('deployment is unavailable or your account does not have access');
  expect(api.mock.calls.map(([path]) => path)).toEqual(['/api/deployment-access', '/api/deployments']);
});

it('sends the designed element order and settings through the existing authorized deployment API', async () => {
  const api = vi.spyOn(apiModule, 'api').mockImplementation(async (path, _session, options) => {
    if (path === '/api/deployment-access') return ownerAccess;
    if (options?.method === 'POST') return { id: 'one', name: 'My page', region: 'us-west-2', status: 'running' };
    return [];
  });
  render(<App authenticatedSession={session} />);
  await waitFor(() => expect(screen.getByRole('button', { name: 'New deployment' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'New deployment' }));
  const checklist = within(screen.getByRole('region', { name: 'Publish checklist' }));
  expect(checklist.getByText('This template publishes an empty page.', { exact: false })).toBeVisible();
  fireEvent.click(screen.getByRole('radio', { name: /Visual builder/ }));
  fireEvent.change(screen.getByLabelText('Deployment name'), { target: { value: 'My page' } });
  fireEvent.click(screen.getByRole('button', { name: 'Deploy site' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Add between 1 and 40 elements');
  fireEvent.click(screen.getByRole('button', { name: 'Add Heading' }));
  expect(checklist.getByText(/Replace starter text in element 1/)).toBeVisible();
  fireEvent.change(screen.getByLabelText('Element text'), { target: { value: 'Welcome home' } });
  expect(checklist.queryByText(/Replace starter text/)).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Alignment'), { target: { value: 'center' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add Button' }));
  fireEvent.change(screen.getByLabelText('Element text'), { target: { value: 'Visit us' } });
  fireEvent.change(screen.getByLabelText('Button URL'), { target: { value: 'javascript:alert(1)' } });
  expect(checklist.getByText(/Missing or invalid: Element 2 button link/)).toBeVisible();
  fireEvent.submit(screen.getByRole('button', { name: 'Deploy site' }).closest('form')!);
  expect(await screen.findByRole('alert')).toHaveTextContent('Element 2 needs a complete HTTPS URL');
  fireEvent.change(screen.getByLabelText('Button URL'), { target: { value: 'https://example.com' } });
  expect(checklist.getByText(/Link formats look valid/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Place beside previous' }));
  fireEvent.click(screen.getByRole('button', { name: 'Deploy site' }));
  await waitFor(() => expect(api).toHaveBeenCalledWith('/api/deployments', session, expect.objectContaining({
    method: 'POST', body: expect.objectContaining({
      template: 'builder', blocks: [
        expect.objectContaining({ type: 'heading', text: 'Welcome home', align: 'center' }),
        expect.objectContaining({ type: 'button', text: 'Visit us', url: 'https://example.com', beside: true }),
      ],
    }),
  })));
});

it('flags only unchanged startup section text in the publish checklist', () => {
  render(<App />);
  fireEvent.click(screen.getByRole('button', { name: 'New deployment' }));
  fireEvent.click(screen.getByRole('radio', { name: /Visual builder/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Add Hero section' }));
  const checklist = within(screen.getByRole('region', { name: 'Publish checklist' }));
  expect(checklist.getByText('Replace starter text in elements 1, 2, 3.', { exact: false })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Edit element 1' }));
  fireEvent.change(screen.getByLabelText('Element text'), { target: { value: 'About our studio' } });
  expect(checklist.getByText('Replace starter text in elements 2, 3.', { exact: false })).toBeVisible();
});

it('reuses product configuration and excludes it when the catalog is removed', async () => {
  const api = vi.spyOn(apiModule, 'api').mockImplementation(async path => path === '/api/deployment-access' ? ownerAccess : []);
  render(<App authenticatedSession={session} />);
  await waitFor(() => expect(screen.getByRole('button', { name: 'New deployment' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'New deployment' }));
  fireEvent.click(screen.getByRole('radio', { name: /Visual builder/ }));
  fireEvent.change(screen.getByLabelText('Deployment name'), { target: { value: 'Page' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add Product catalog' }));
  expect(screen.getByLabelText('Product 1 Stripe Payment Link')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Delete element' }));
  expect(screen.queryByLabelText('Product 1 Stripe Payment Link')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Add Text' }));
  fireEvent.click(screen.getByRole('button', { name: 'Deploy site' }));
  await waitFor(() => expect(api).toHaveBeenCalledWith('/api/deployments', session, expect.objectContaining({
    method: 'POST', body: expect.not.objectContaining({ products: expect.anything() }),
  })));
});

it('saves incomplete private drafts and reloads them with fresh editor history', async () => {
  let saved: object | undefined;
  const api = vi.spyOn(apiModule, 'api').mockImplementation(async (path, _session, options) => {
    if (path === '/api/deployment-access') return ownerAccess;
    if (path === '/api/builder-draft') {
      if (options?.method === 'PUT') saved = options.body;
      return { draft: saved };
    }
    return [];
  });
  render(<App authenticatedSession={session} />);
  await waitFor(() => expect(screen.getByRole('button', { name: 'New deployment' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'New deployment' }));
  fireEvent.click(screen.getByRole('radio', { name: /Visual builder/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
  await screen.findByText('Draft saved to your account. It does not change the published site.');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Load draft' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Add Product catalog' }));
  fireEvent.change(screen.getByLabelText('Product 1 price (USD)'), { target: { value: '19.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
  await waitFor(() => expect(api).toHaveBeenCalledWith('/api/builder-draft', session, expect.objectContaining({
    method: 'PUT', body: expect.objectContaining({ draftProducts: [expect.objectContaining({ price: '19.' })] }),
  })));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Load draft' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Delete element' }));
  fireEvent.click(screen.getByRole('button', { name: 'Load draft' }));
  await waitFor(() => expect(screen.getByLabelText('Product 1 price (USD)')).toHaveValue('19.'));
  expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();
});

it('creates and revokes a reviewer link from unsaved edits without publishing', async () => {
  const url = `https://portal.example/preview/${'a'.repeat(64)}/${'b'.repeat(64)}`;
  const api = vi.spyOn(apiModule, 'api').mockImplementation(async (path, _session, options) => {
    if (path === '/api/deployment-access') return ownerAccess;
    if (path === '/api/builder-draft/preview') {
      return options?.method === 'DELETE' ? { revoked: true } : { url, expiresAt: '2027-01-01T00:00:00Z' };
    }
    if (path === '/api/deployments' && !options?.method) return [];
    throw new Error(`Unexpected request: ${path}`);
  });
  render(<App authenticatedSession={session} />);
  await waitFor(() => expect(screen.getByRole('button', { name: 'New deployment' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'New deployment' }));
  fireEvent.click(screen.getByRole('radio', { name: /Visual builder/ }));
  const share = screen.getByRole('button', { name: 'Create preview link' });
  expect(share).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Add Heading' }));
  fireEvent.click(share);
  expect(await screen.findByRole('textbox', { name: 'Shareable preview URL' })).toHaveValue(url);
  expect(screen.getByRole('link', { name: 'Open draft preview' })).toHaveAttribute('href', url);
  expect(api).toHaveBeenCalledWith('/api/builder-draft/preview', session, {
    method: 'PUT', body: expect.objectContaining({ blocks: [expect.objectContaining({ type: 'heading' })] }),
  });
  fireEvent.click(screen.getByRole('button', { name: 'Revoke preview link' }));
  expect(await screen.findByText('Preview link revoked.')).toBeVisible();
  expect(screen.queryByRole('link', { name: 'Open draft preview' })).not.toBeInTheDocument();
  expect(api).not.toHaveBeenCalledWith('/api/builder-draft', expect.anything(), expect.anything());
  expect(api).not.toHaveBeenCalledWith('/api/deployments', expect.anything(), expect.objectContaining({ method: 'POST' }));
});

it('loads an existing builder site and publishes changes through PATCH without creating another site', async () => {
  const id = 'a'.repeat(32);
  const site = { id, name: 'Startup', region: 'us-west-2', status: 'ready', canEdit: true, url: 'https://example.cloudfront.net' };
  const design = { name: 'Startup', region: 'us-west-2', template: 'builder', style: 'modern', businessName: '', listTitle: '', items: '',
    blocks: [{ id: 'intro', type: 'heading', text: 'Original', url: '', alt: '', align: 'left', size: 'medium' }] };
  const api = vi.spyOn(apiModule, 'api').mockImplementation(async (path, _session, options) => {
    if (path === '/api/deployment-access') return ownerAccess;
    if (path === `/api/deployments/${id}/design`) return options?.method === 'PATCH' ? { ...site, status: 'running' } : design;
    return [site];
  });

  render(<App authenticatedSession={session} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Edit Startup' }));
  expect(await screen.findByText('Edit existing site')).toBeInTheDocument();
  const checklist = within(screen.getByRole('region', { name: 'Publish checklist' }));
  expect(checklist.getByText(/Page title: Startup/)).toBeVisible();
  expect(screen.getByLabelText('AWS region')).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Add Waitlist form' }));
  expect(checklist.getByText(/use the First publish guide to check form validation/)).toBeVisible();
  fireEvent.change(screen.getByLabelText('Element text'), { target: { value: '' } });
  expect(checklist.getByText(/Add a title to the form in element 2/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Delete element' }));
  expect(checklist.getByText(/No contact or waitlist forms/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Edit element 1' }));
  fireEvent.change(screen.getByLabelText('Element text'), { target: { value: 'Updated' } });
  fireEvent.click(screen.getByRole('button', { name: 'Publish changes' }));
  await waitFor(() => expect(api).toHaveBeenCalledWith(`/api/deployments/${id}/design`, session, expect.objectContaining({
    method: 'PATCH', body: expect.objectContaining({ blocks: [expect.objectContaining({ text: 'Updated' })] }),
  })));
  expect(api).not.toHaveBeenCalledWith('/api/deployments', session, expect.objectContaining({ method: 'POST' }));
});

it('preserves independent React and visual drafts and republishes React on the same deployment', async () => {
  const id = 'a'.repeat(32);
  const site = { id, name: 'React Site', region: 'us-west-2', status: 'ready', canEdit: true, url: 'https://example.cloudfront.net' };
  const design = { name: site.name, region: site.region, template: 'builder', style: 'warm', businessName: '', listTitle: '', items: '',
    blocks: [{ id: 'intro', type: 'heading', text: 'Visual heading', url: '', alt: '', align: 'left', size: 'medium' }] };
  let saved: object | undefined;
  const path = `/api/deployments/${id}/design`;
  const api = vi.spyOn(apiModule, 'api').mockImplementation(async (request, _session, options) => {
    if (request === '/api/deployment-access') return ownerAccess;
    if (request === path) return options?.method === 'PATCH' ? { ...site, status: 'running' } : design;
    if (request === '/api/deployments' && !options?.method) return [site];
    if (request === '/api/builder-draft') {
      if (options?.method === 'PUT') saved = options.body;
      return { draft: saved };
    }
    throw new Error(`Unexpected request: ${request}`);
  });
  render(<App authenticatedSession={session} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Edit React Site' }));
  const code = await screen.findByRole('button', { name: 'React code' });
  fireEvent.click(code);
  const editor = await screen.findByRole('textbox', { name: 'App.tsx editor' });
  expect(editor).toHaveProperty('value', expect.stringContaining('Visual heading'));
  expect(screen.getByRole('button', { name: 'Create preview link' })).toBeDisabled();
  const source = 'export default () => <h1>React heading</h1>;';
  fireEvent.change(editor, { target: { value: source } });
  fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
  await screen.findByText(/Draft saved to your account/);
  expect(saved).toMatchObject({ blocks: design.blocks, draftDeploymentId: id, react: { enabled: true, source } });
  expect(saved).not.toHaveProperty('react.script');
  fireEvent.click(screen.getByRole('button', { name: /^Visual$/ }));
  expect(screen.getByRole('heading', { name: 'Visual heading' })).toBeVisible();
  fireEvent.click(code);
  expect(await screen.findByRole('textbox', { name: 'App.tsx editor' })).toHaveValue(source);
  fireEvent.change(screen.getByRole('textbox', { name: 'App.tsx editor' }), { target: { value: 'broken' } });
  fireEvent.click(screen.getByRole('button', { name: 'Load draft' }));
  await waitFor(() => expect(screen.getByRole('textbox', { name: 'App.tsx editor' })).toHaveValue(source));
  fireEvent.click(screen.getByRole('button', { name: 'Publish changes' }));
  await screen.findByText(/The existing URL and infrastructure are retained/);
  expect(api).toHaveBeenCalledWith(path, session, expect.objectContaining({
    method: 'PATCH', body: expect.objectContaining({
      blocks: design.blocks, react: expect.objectContaining({ source, script: expect.any(String) }),
    }),
  }));
  expect(api).not.toHaveBeenCalledWith('/api/deployments', session, expect.objectContaining({ method: 'POST' }));
});

it('saves and publishes connected elements without changing per-site billing', async () => {
  const id = 'a'.repeat(32);
  const site = { id, name: 'Portal', region: 'us-west-2', status: 'ready', canEdit: true };
  const design = { name: 'Portal', region: 'us-west-2', template: 'builder', style: 'modern', businessName: '', listTitle: '', items: '',
    blocks: [{ id: 'intro', type: 'heading', text: 'Welcome', url: '', alt: '', align: 'left', size: 'medium' }] };
  const api = vi.spyOn(apiModule, 'api').mockImplementation(async (path, _session, options) => {
    if (path === '/api/deployment-access') return { ...ownerAccess, billingModel: 'site-features', dynamicEnabled: true, canUseDynamic: true };
    if (path === `/api/deployments/${id}/design`) return options?.method === 'PATCH' ? { ...site, status: 'running' } : design;
    if (path === '/api/builder-draft' && options?.method === 'PUT') return { draft: options.body };
    return [site];
  });
  render(<App authenticatedSession={session} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Edit Portal' }));
  fireEvent.click(await screen.findByLabelText('Enable data and member accounts'));
  fireEvent.click(screen.getByRole('button', { name: 'Add Connected form' }));
  expect(screen.getByRole('button', { name: 'React code' })).toBeDisabled();
  expect(screen.getByText('Connected to Requests')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Create client review link' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
  await screen.findByText(/Draft saved to your account/);
  const expected = { dynamic: { collections: [defaultDynamicCollection()] },
    blocks: expect.arrayContaining([expect.objectContaining({ type: 'data-form', collection: 'requests' })]) };
  expect(api).toHaveBeenCalledWith('/api/builder-draft', session, expect.objectContaining({ method: 'PUT', body: expect.objectContaining(expected) }));
  fireEvent.click(screen.getByRole('button', { name: 'Publish changes' }));
  await waitFor(() => expect(api).toHaveBeenCalledWith(`/api/deployments/${id}/design`, session,
    expect.objectContaining({ method: 'PATCH', body: expect.objectContaining({ ...expected, billingSiteId: id }) })));
});

it('retains existing dynamic drafts but blocks publishing when dynamic access is unavailable', async () => {
  const id = 'b'.repeat(32);
  const site = { id, name: 'Portal', region: 'us-west-2', status: 'ready', canEdit: true, canData: true };
  const design = { name: 'Portal', region: 'us-west-2', template: 'builder', style: 'modern', businessName: '', listTitle: '', items: '',
    dynamic: { collections: [defaultDynamicCollection()] },
    blocks: [{ id: 'intro', type: 'data-list', collection: 'requests', text: 'Requests', url: '', alt: '', align: 'left', size: 'medium' }] };
  const api = vi.spyOn(apiModule, 'api').mockImplementation(async (path, _session, options) => {
    if (path === '/api/deployment-access') return { ...ownerAccess, dynamicEnabled: true, canUseDynamic: false };
    if (path === `/api/deployments/${id}/design`) return design;
    if (path === '/api/builder-draft' && options?.method === 'PUT') return { draft: options.body };
    return [site];
  });
  render(<App authenticatedSession={session} />);
  expect(await screen.findByRole('button', { name: 'Data for Portal' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Edit Portal' }));
  expect(await screen.findByLabelText('Enable data and member accounts')).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
  await screen.findByText(/Draft saved to your account/);
  expect(api).toHaveBeenCalledWith('/api/builder-draft', session, expect.objectContaining({ body: expect.objectContaining({ dynamic: design.dynamic }) }));
  fireEvent.click(screen.getByRole('button', { name: 'Publish changes' }));
  expect(await screen.findByText('Dynamic apps are not currently available for publishing.')).toBeVisible();
  expect(api).not.toHaveBeenCalledWith(`/api/deployments/${id}/design`, session, expect.objectContaining({ method: 'PATCH' }));
});
