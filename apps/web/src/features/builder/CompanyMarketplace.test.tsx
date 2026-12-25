import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { strFromU8, strToU8, unzipSync } from 'fflate';
import { CompanyMarketplace, buildStarterPackage } from './CompanyMarketplace';
import { CompanyAgents } from './CompanyAgents';
import { CompanyAgentWorkspace } from './CompanyAgentWorkspace';
import { CompanyAgentHosting } from './CompanyAgentHosting';
import { api } from '../../shared/api';
import { parseCompanyPackage } from './companyPackages';

vi.mock('../../shared/api', async importOriginal => ({
  ...await importOriginal<typeof import('../../shared/api')>(),
  api: vi.fn(),
}));

const agentCatalog = { agents: [
  { agentId: 'company-builder', publishPrice: { amount: 2900, currency: 'usd', type: 'one_time' } },
  { agentId: 'strategist', publishPrice: { amount: 1200, currency: 'usd', type: 'one_time' } },
  { agentId: 'launch-planner', publishPrice: { amount: 1200, currency: 'usd', type: 'one_time' } },
  { agentId: 'website-copywriter', publishPrice: { amount: 1200, currency: 'usd', type: 'one_time' } },
] };

beforeEach(() => {
  vi.mocked(api).mockImplementation(async path => {
    if (path === '/api/company-agents/catalog') return agentCatalog;
    throw new Error(`Unexpected request: ${path}`);
  });
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

it('packages the three starter files without changing their content', async () => {
  const contents: Record<string, string> = {
    'agent.py': 'def run(payload, context): pass',
    'agent.json': '{"id":"draft-inspector"}',
    'marketplace.json': '{"agentId":"draft-inspector"}',
  };
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    const name = path.split('/').pop()!;
    return { ok: true, headers: new Headers(), arrayBuffer: async () => strToU8(contents[name]).buffer };
  }));
  const archive = unzipSync(await buildStarterPackage());
  expect(Object.keys(archive).sort()).toEqual(Object.keys(contents).sort());
  for (const [name, content] of Object.entries(contents)) expect(strFromU8(archive[name])).toBe(content);
});

it('reports a starter package download failure', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }));
  render(<CompanyMarketplace />);
  fireEvent.click(screen.getByRole('button', { name: 'Download starter package (.zip)' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Unable to download');
});

it('rejects the HTML fallback returned for a missing starter file', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, headers: new Headers({ 'content-type': 'text/html' }) }));
  await expect(buildStarterPackage()).rejects.toThrow('Unable to download');
});

it('provides the Python starter files separately from the runnable presets', () => {
  render(<CompanyMarketplace />);
  const starter = within(screen.getByRole('list', { name: 'Python agent starter files' }));
  for (const file of ['agent.py', 'agent.json', 'marketplace.json']) {
    const link = starter.getByRole('link', { name: file });
    expect(link).toHaveAttribute('href', `/agent-template/${file}`);
    expect(link).toHaveAttribute('download');
  }
});

it('shows only offered or purchased agents in the authenticated library', async () => {
  const session = { actorId: 'operator', token: 'test-token' };
  vi.mocked(api).mockImplementation(async path => {
    if (path === '/api/company-agents/catalog') return agentCatalog;
    if (path === '/api/billing/agent-purchases') return { availablePackages: ['strategist'], purchasedPackages: ['launch-planner'] };
    throw new Error('Checkout is temporarily unavailable.');
  });
  render(<CompanyAgentHosting session={session} sites={[]} />);
  fireEvent.click(screen.getByRole('button', { name: 'Open agent library' }));
  expect(await screen.findByText(/Company Strategist/)).toBeVisible();
  expect(await screen.findAllByText(/\$12\.00 one-time/)).toHaveLength(2);
  expect(screen.getByText(/Launch Planner/)).toBeVisible();
  expect(screen.queryByText('Website Copywriter')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'See price and buy' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Checkout is temporarily unavailable.');
  expect(api).toHaveBeenLastCalledWith('/api/billing/agent-checkout', session,
    expect.objectContaining({ method: 'POST', body: { package: 'strategist' } }));
});

it('shows manifest publication prices and links each agent to hosting', async () => {
  render(<CompanyMarketplace />);
  const strategist = screen.getByRole('region', { name: 'Company Strategist' });
  expect(await within(strategist).findByText('$12.00 one-time · compute costs separate')).toBeVisible();
  expect(within(strategist).getByRole('link', { name: 'Publish Company Strategist' }))
    .toHaveAttribute('href', '/agents/hosting?agent=strategist&checkout=1');
  const bundle = screen.getByRole('region', { name: 'Company Builder' });
  expect(within(bundle).getByText('$29.00 one-time · compute costs separate')).toBeVisible();
});

it('starts checkout for the selected unowned agent once and reports failures', async () => {
  window.history.replaceState(null, '', '/agents/hosting?agent=strategist&checkout=1');
  vi.mocked(api).mockImplementation(async path => {
    if (path === '/api/company-agents/catalog') return agentCatalog;
    if (path === '/api/billing/agent-purchases') return { availablePackages: ['strategist'], purchasedPackages: [] };
    if (path === '/api/billing/agent-checkout') throw new Error('Checkout is temporarily unavailable.');
    throw new Error(`Unexpected request: ${path}`);
  });
  const session = { actorId: 'operator', token: 'test-token' };
  render(<StrictMode><CompanyAgentHosting session={session} sites={[]} /></StrictMode>);
  expect(await screen.findByRole('alert')).toHaveTextContent('Checkout is temporarily unavailable.');
  expect(api).toHaveBeenCalledWith('/api/billing/agent-checkout', session,
    expect.objectContaining({ method: 'POST', body: { package: 'strategist' } }));
  expect(vi.mocked(api).mock.calls.filter(([path]) => path === '/api/billing/agent-checkout')).toHaveLength(1);
  expect(window.location.search).toBe('?agent=strategist');
});

it('does not start another checkout for an owned or unavailable agent', async () => {
  window.history.replaceState(null, '', '/agents/hosting?agent=strategist&checkout=1');
  vi.mocked(api).mockImplementation(async path => {
    if (path === '/api/company-agents/catalog') return agentCatalog;
    if (path === '/api/billing/agent-purchases') return { availablePackages: [], purchasedPackages: ['strategist'] };
    throw new Error(`Unexpected request: ${path}`);
  });
  render(<CompanyAgentHosting session={{ actorId: 'operator', token: 'test-token' }} sites={[]} />);
  expect(await screen.findByRole('button', { name: 'Download package' })).toBeVisible();
  await waitFor(() => expect(window.location.search).toBe('?agent=strategist'));
  expect(vi.mocked(api).mock.calls.some(([path]) => path === '/api/billing/agent-checkout')).toBe(false);
  cleanup();

  window.history.replaceState(null, '', '/agents/hosting?agent=launch-planner&checkout=1');
  render(<CompanyAgentHosting session={{ actorId: 'operator', token: 'test-token' }} sites={[]} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('This agent is not available for purchase.');
  expect(vi.mocked(api).mock.calls.some(([path]) => path === '/api/billing/agent-checkout')).toBe(false);
});

it('does not restart checkout on a Stripe return', async () => {
  window.history.replaceState(null, '', '/agents/hosting?agent=strategist&agentPurchase=cancelled');
  vi.mocked(api).mockImplementation(async path => {
    if (path === '/api/company-agents/catalog') return agentCatalog;
    if (path === '/api/billing/agent-purchases') return { availablePackages: ['strategist'], purchasedPackages: [] };
    throw new Error(`Unexpected request: ${path}`);
  });
  render(<CompanyAgentHosting session={{ actorId: 'operator', token: 'test-token' }} sites={[]} />);
  expect(await screen.findByRole('button', { name: 'See price and buy' })).toBeVisible();
  expect(vi.mocked(api).mock.calls.some(([path]) => path === '/api/billing/agent-checkout')).toBe(false);
});

it('does not offer publication links when the catalog is unavailable', async () => {
  vi.mocked(api).mockRejectedValue(new Error('Catalog offline'));
  render(<CompanyMarketplace />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Catalog offline');
  expect(screen.queryByRole('link', { name: 'Publish Company Strategist' })).not.toBeInTheDocument();
});

it('retains the selected agent on the hosting page', async () => {
  window.history.replaceState(null, '', '/agents/hosting?agent=launch-planner');
  vi.mocked(api).mockImplementation(async path => {
    if (path === '/api/company-agents/catalog') return agentCatalog;
    if (path === '/api/billing/agent-purchases') return { availablePackages: [], purchasedPackages: ['strategist', 'launch-planner'] };
    if (path.endsWith('/site-worker')) return { worker: null };
    if (path.endsWith('/agents')) return { agents: [] };
    throw new Error(`Unexpected request: ${path}`);
  });
  render(<CompanyAgentHosting session={{ actorId: 'operator', token: 'test-token' }}
    sites={[{ id: 'site-a', name: 'Site A', status: 'ready' }]} />);
  expect(await screen.findByLabelText('Agent')).toHaveValue('launch-planner');
  expect(screen.getByRole('heading', { name: 'Agent library' })).toBeVisible();
});

it('does not permit checkout when the manifest catalog is unavailable', async () => {
  vi.mocked(api).mockImplementation(async path => {
    if (path === '/api/billing/agent-purchases') return { availablePackages: ['strategist'], purchasedPackages: [] };
    throw new Error('Catalog offline');
  });
  render(<CompanyAgentHosting session={{ actorId: 'operator', token: 'test-token' }} sites={[]} />);
  fireEvent.click(screen.getByRole('button', { name: 'Open agent library' }));
  expect(await screen.findByRole('button', { name: 'See price and buy' })).toBeDisabled();
  expect(await screen.findByText(/Publication prices unavailable/)).toHaveTextContent('Catalog offline');
});

it('publishes a worker for the selected site and lets the owner refresh and pause it', async () => {
  const session = { actorId: 'operator', token: 'test-token' };
  const path = '/api/deployments/second/site-worker';
  const pending = { worker: { status: 'pending' } };
  vi.mocked(api).mockResolvedValueOnce({ worker: null }).mockResolvedValueOnce({ worker: null })
    .mockResolvedValueOnce(pending).mockResolvedValueOnce(pending)
    .mockResolvedValueOnce({ worker: { status: 'healthy', checkedAt: '2026-12-22T12:00:00Z' } })
    .mockResolvedValue({ worker: null });
  render(<CompanyAgentHosting session={session} sites={[
    { id: 'first', name: 'First site', status: 'ready' },
    { id: 'second', name: 'Second site', status: 'ready' },
  ]} />);
  await screen.findByText('Not running');
  fireEvent.change(screen.getByLabelText('Published site'), { target: { value: 'second' } });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Publish worker' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Publish worker' }));
  expect(await screen.findByText(/waiting for the first check/)).toBeVisible();
  expect(api).toHaveBeenCalledWith(path, session, expect.objectContaining({ method: 'POST' }));
  fireEvent.click(screen.getByRole('button', { name: 'Refresh status' }));
  expect(await screen.findByText(/Last check: reachable/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Pause worker' }));
  expect(await screen.findByText('Not running')).toBeVisible();
  expect(api).toHaveBeenCalledWith(path, session, expect.objectContaining({ method: 'DELETE' }));
});

it('publishes, runs, and removes a purchased site agent', async () => {
  const session = { actorId: 'operator', token: 'test-token' };
  let published = false;
  vi.mocked(api).mockImplementation(async (path, _session, options) => {
    if (path.endsWith('/site-worker')) return { worker: null };
    if (path === '/api/billing/agent-purchases') return { availablePackages: ['strategist'], purchasedPackages: ['strategist'] };
    if (path.endsWith('/agents') && !options?.method) return { agents: published ? [{ package: 'strategist', status: 'ready' }] : [] };
    if (path.endsWith('/agents/strategist') && options?.method === 'POST') {
      published = true;
      return { agent: { package: 'strategist', status: 'ready' } };
    }
    if (path.endsWith('/agents/strategist/run')) return { package: 'strategist', positioning: 'A helpful suggestion.' };
    if (path.endsWith('/agents/strategist') && options?.method === 'DELETE') {
      published = false;
      return { agent: null };
    }
    throw new Error(`Unexpected request: ${path}`);
  });
  render(<CompanyAgentHosting session={session} sites={[{ id: 'site-a', name: 'Site A', status: 'ready' }]} />);
  fireEvent.click(screen.getByRole('button', { name: 'Manage site agents' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Publish agent' }));
  expect(await screen.findByRole('button', { name: 'Run agent' })).toBeVisible();
  fireEvent.change(screen.getByLabelText('Agent brief'), { target: { value: 'Review my site' } });
  fireEvent.click(screen.getByRole('button', { name: 'Run agent' }));
  expect(await screen.findByText('A helpful suggestion.')).toBeVisible();
  expect(api).toHaveBeenCalledWith('/api/deployments/site-a/agents/strategist/run', session,
    expect.objectContaining({ method: 'POST', body: { brief: 'Review my site' }, timeoutMs: 255000 }));
  fireEvent.click(screen.getByRole('button', { name: 'Unpublish agent' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm unpublish' }));
  expect(await screen.findByRole('button', { name: 'Publish agent' })).toBeVisible();
});

it('allows agent cleanup when purchase verification is unavailable', async () => {
  vi.mocked(api).mockImplementation(async path => {
    if (path.endsWith('/site-worker')) return { worker: null };
    if (path === '/api/billing/agent-purchases') throw new Error('Stripe unavailable');
    if (path.endsWith('/agents')) return { agents: [{ package: 'strategist', status: 'ready' }] };
    throw new Error(`Unexpected request: ${path}`);
  });
  render(<CompanyAgentHosting session={{ actorId: 'operator', token: 'test-token' }}
    sites={[{ id: 'site-a', name: 'Site A', status: 'ready' }]} />);
  fireEvent.click(screen.getByRole('button', { name: 'Manage site agents' }));
  expect(await screen.findByRole('button', { name: 'Unpublish agent' })).toBeEnabled();
  expect(await screen.findByText(/Agent library unavailable/)).toHaveTextContent('Stripe unavailable');
  expect(screen.queryByRole('button', { name: 'Run agent' })).not.toBeInTheDocument();
});

it('offers four downloadable packages and imports a role without sending the file to the gateway', async () => {
  const catalog = render(<CompanyMarketplace />);
  const downloads = screen.getAllByRole('link', { name: /^Download / });
  expect(downloads).toHaveLength(4);
  expect(downloads.map(link => parseCompanyPackage(decodeURIComponent(link.getAttribute('href')!.split(',', 2)[1]))).sort())
    .toEqual(['company-builder', 'launch-planner', 'strategist', 'website-copywriter']);
  const download = screen.getByRole('link', { name: 'Download Company Strategist' });
  expect(download).toHaveAttribute('download', 'roolinx-strategist.json');
  const text = decodeURIComponent(download.getAttribute('href')!.split(',', 2)[1]);
  expect(vi.mocked(api).mock.calls.map(([path]) => path)).toEqual(['/api/company-agents/catalog']);
  catalog.unmount();

  const session = { actorId: 'operator', token: 'test-token' };
  vi.mocked(api).mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ package: 'strategist', historyId: 'current', positioning: 'Coffee for commuters.' });
  render(<CompanyAgents session={session} canApply isDraft={(value): value is string => typeof value === 'string'} onApply={vi.fn()} />);
  const input = await screen.findByLabelText('Import agent package');
  const file = (contents: string) => Object.assign(new File([contents], 'roolinx-strategist.json'), {
    text: () => Promise.resolve(contents),
  });

  fireEvent.change(input, { target: { files: [file(text.replace('"version": 1', '"version": 2'))] } });
  expect(await screen.findByRole('alert')).toHaveTextContent('supported Company Agents version 1 package');
  fireEvent.change(input, { target: { files: [file(text)] } });
  expect(await screen.findByText('Active package: Company Strategist')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Company brief'), { target: { value: 'Coffee carts' } });
  fireEvent.click(screen.getByRole('button', { name: 'Run agent' }));
  expect(await screen.findByText('Coffee for commuters.')).toBeVisible();
  expect(api).toHaveBeenLastCalledWith('/api/builder-draft/company-agents', session, expect.objectContaining({
    method: 'POST', body: { prompt: 'Coffee carts', historyId: '', package: 'strategist' },
  }));
  expect(screen.queryByRole('button', { name: 'Open draft in visual builder' })).not.toBeInTheDocument();
  expect(screen.queryByLabelText('Import agent package')).not.toBeInTheDocument();
});

it.each([
  { package: 'constructor' },
  { endpoint: 'http://localhost:11434' },
])('rejects a non-catalog ID or extra configuration: %j', overrides => {
  expect(() => parseCompanyPackage(JSON.stringify({
    format: 'roolinx-company-agent', version: 1, package: 'strategist', ...overrides,
  }))).toThrow('supported Company Agents version 1 package');
});

it('runs a selected role in the local runtime without a package or deployment permission', async () => {
  const session = { actorId: 'operator', token: 'test-token' };
  vi.mocked(api).mockResolvedValueOnce(null).mockResolvedValueOnce({
    package: 'strategist', historyId: 'current', positioning: 'Coffee for commuters.',
  });
  render(<CompanyAgentWorkspace session={session} />);
  fireEvent.change(await screen.findByLabelText('Choose an agent or workflow'), { target: { value: 'strategist' } });
  fireEvent.change(screen.getByLabelText('Company brief'), { target: { value: 'Coffee carts' } });
  fireEvent.click(screen.getByRole('button', { name: 'Run agent' }));
  expect(await screen.findByText('Coffee for commuters.')).toBeVisible();
  expect(api).toHaveBeenLastCalledWith('/api/company-agents', session, expect.objectContaining({
    method: 'POST', body: { prompt: 'Coffee carts', historyId: '', package: 'strategist' },
  }));
});

it('keeps an in-flight run when the same user refreshes their access token', async () => {
  const session = { actorId: 'operator', token: 'test-token' };
  let finish: (value: unknown) => void = () => { throw new Error('The model request did not start.'); };
  vi.mocked(api).mockResolvedValue(null).mockImplementationOnce(async () => null)
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const { rerender } = render(<CompanyAgentWorkspace session={session} />);
  fireEvent.change(await screen.findByLabelText('Choose an agent or workflow'), { target: { value: 'strategist' } });
  fireEvent.change(screen.getByLabelText('Company brief'), { target: { value: 'Coffee carts' } });
  fireEvent.click(screen.getByRole('button', { name: 'Run agent' }));
  const run = vi.mocked(api).mock.calls[1][2];
  rerender(<CompanyAgentWorkspace session={{ ...session, token: 'renewed-token' }} />);
  expect(run?.signal?.aborted).toBe(false);
  finish({ package: 'strategist', historyId: 'current', positioning: 'Coffee for commuters.' });
  expect(await screen.findByText('Coffee for commuters.')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Clear company history' }));
  expect(api).toHaveBeenLastCalledWith('/api/company-agents', { ...session, token: 'renewed-token' }, expect.objectContaining({ method: 'DELETE' }));
});

it('branches from the selected completed canvas node and saves its position', async () => {
  const session = { actorId: 'operator', token: 'test-token' };
  const result = { package: 'strategist', historyId: 'root-history', positioning: 'Coffee for commuters.' };
  const root = { id: 'root', parentId: '', prompt: 'Coffee carts', package: 'strategist', status: 'completed', x: 20, y: 20, result };
  const ownership = { purchasesAvailable: true, purchasedPackages: ['strategist'] };
  const canvas = { version: 1, ...ownership, nodes: [root] };
  const branched = { version: 1, ...ownership, nodes: [root, { id: 'child', parentId: 'root', prompt: 'At stations',
    package: 'strategist', status: 'completed', x: 360, y: 220,
    result: { ...result, historyId: 'child-history', positioning: 'Coffee for station commuters.' } }] };
  vi.mocked(api).mockResolvedValueOnce(null).mockResolvedValueOnce(canvas).mockResolvedValueOnce(branched)
    .mockResolvedValueOnce({ ...branched, nodes: [{ ...root, x: 60 }, branched.nodes[1]] });
  render(<CompanyAgentWorkspace session={session} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Open branching canvas' }));
  const rootNode = await screen.findByRole('article', { name: 'Company Strategist: completed' });
  fireEvent.click(within(rootNode).getByRole('button', { name: /Coffee carts/ }));
  expect(screen.getByText('Coffee for commuters.')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Branch revision'), { target: { value: 'At stations' } });
  fireEvent.click(screen.getByRole('button', { name: 'Create branch' }));
  await waitFor(() => expect(api).toHaveBeenCalledWith('/api/company-agents/canvas', session, expect.objectContaining({
    method: 'POST', body: { parentId: 'root', prompt: 'At stations', package: 'strategist' },
  })));
  expect(await screen.findByText('At stations')).toBeVisible();
  fireEvent.click(within(rootNode).getByRole('button', { name: 'Move right' }));
  await waitFor(() => expect(api).toHaveBeenCalledWith('/api/company-agents/canvas', session, expect.objectContaining({
    method: 'PATCH', body: { id: 'root', x: 60, y: 20 },
  })));
});

it('refreshes queued canvas runs until they complete', async () => {
  const session = { actorId: 'operator', token: 'test-token' };
  const queued = { id: 'run', parentId: '', prompt: 'Coffee carts', package: 'strategist', status: 'queued', x: 20, y: 20 };
  const ownership = { purchasesAvailable: true, purchasedPackages: ['strategist'] };
  vi.mocked(api).mockResolvedValueOnce(null).mockResolvedValueOnce({ version: 1, ...ownership, nodes: [queued] })
    .mockResolvedValueOnce({ version: 1, ...ownership, nodes: [{ ...queued, status: 'completed',
      result: { package: 'strategist', historyId: 'history', positioning: 'Done.' } }] });
  render(<CompanyAgentWorkspace session={session} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Open branching canvas' }));
  expect(await screen.findByText('Status: queued')).toBeVisible();
  expect(await screen.findByText('Status: completed', {}, { timeout: 5000 })).toBeVisible();
});

it('shows no agents when purchases are unavailable', async () => {
  const session = { actorId: 'operator', token: 'test-token' };
  vi.mocked(api).mockResolvedValueOnce(null).mockResolvedValueOnce({
    version: 1, purchasesAvailable: false, purchasedPackages: [], nodes: [],
  });
  render(<CompanyAgentWorkspace session={session} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Open branching canvas' }));
  expect(await screen.findByText(/Agent purchases are not available yet/)).toBeVisible();
  expect(screen.queryByLabelText('Choose an agent or workflow')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Run new brief' })).not.toBeInTheDocument();
});

it('shows an empty state when no agents are owned', async () => {
  const session = { actorId: 'operator', token: 'test-token' };
  vi.mocked(api).mockResolvedValueOnce(null).mockResolvedValueOnce({
    version: 1, purchasesAvailable: true, purchasedPackages: [], nodes: [],
  });
  render(<CompanyAgentWorkspace session={session} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Open branching canvas' }));
  expect(await screen.findByText('You have no purchased agents yet.')).toBeVisible();
  expect(screen.queryByLabelText('Choose an agent or workflow')).not.toBeInTheDocument();
});

it('rejects canvas nodes for agents outside the purchased list', async () => {
  const session = { actorId: 'operator', token: 'test-token' };
  vi.mocked(api).mockResolvedValueOnce(null).mockResolvedValueOnce({
    version: 1, purchasesAvailable: true, purchasedPackages: [], nodes: [{
      id: 'unowned', parentId: '', prompt: 'Coffee carts', package: 'strategist',
      status: 'failed', x: 20, y: 20,
    }],
  });
  render(<CompanyAgentWorkspace session={session} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Open branching canvas' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('invalid company canvas');
  expect(screen.queryByText('Coffee carts')).not.toBeInTheDocument();
});

it('limits canvas choices to the purchased packages', async () => {
  const session = { actorId: 'operator', token: 'test-token' };
  vi.mocked(api).mockResolvedValueOnce(null).mockResolvedValueOnce({
    version: 1, purchasesAvailable: true, purchasedPackages: ['strategist'], nodes: [],
  }).mockResolvedValueOnce({
    version: 1, purchasesAvailable: true, purchasedPackages: ['strategist'], nodes: [],
  });
  render(<CompanyAgentWorkspace session={session} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Open branching canvas' }));
  const select = await screen.findByLabelText('Choose an agent or workflow');
  expect(within(select).getAllByRole('option')).toHaveLength(1);
  expect(select).toHaveValue('strategist');
  fireEvent.change(screen.getByLabelText('New company brief'), { target: { value: 'Coffee carts' } });
  fireEvent.click(screen.getByRole('button', { name: 'Run new brief' }));
  await waitFor(() => expect(api).toHaveBeenLastCalledWith('/api/company-agents/canvas', session, expect.objectContaining({
    method: 'POST', body: { parentId: '', prompt: 'Coffee carts', package: 'strategist' },
  })));
});
