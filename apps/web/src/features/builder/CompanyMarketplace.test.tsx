import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CompanyMarketplace } from './CompanyMarketplace';
import { CompanyAgents } from './CompanyAgents';
import { CompanyAgentWorkspace } from './CompanyAgentWorkspace';
import { CompanyAgentHosting } from './CompanyAgentHosting';
import { api } from '../../shared/api';
import { parseCompanyPackage } from './companyPackages';

vi.mock('../../shared/api', async importOriginal => ({
  ...await importOriginal<typeof import('../../shared/api')>(),
  api: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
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

it('offers four downloadable packages and imports a role without sending the file to the gateway', async () => {
  const catalog = render(<CompanyMarketplace />);
  const downloads = screen.getAllByRole('link', { name: /^Download / });
  expect(downloads).toHaveLength(4);
  expect(downloads.map(link => parseCompanyPackage(decodeURIComponent(link.getAttribute('href')!.split(',', 2)[1]))).sort())
    .toEqual(['company-builder', 'launch-planner', 'strategist', 'website-copywriter']);
  const download = screen.getByRole('link', { name: 'Download Company Strategist' });
  expect(download).toHaveAttribute('download', 'roolinx-strategist.json');
  const text = decodeURIComponent(download.getAttribute('href')!.split(',', 2)[1]);
  expect(api).not.toHaveBeenCalled();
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
  const canvas = { version: 1, nodes: [root] };
  const branched = { version: 1, nodes: [root, { id: 'child', parentId: 'root', prompt: 'At stations',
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
  vi.mocked(api).mockResolvedValueOnce(null).mockResolvedValueOnce({ version: 1, nodes: [queued] })
    .mockResolvedValueOnce({ version: 1, nodes: [{ ...queued, status: 'completed',
      result: { package: 'strategist', historyId: 'history', positioning: 'Done.' } }] });
  render(<CompanyAgentWorkspace session={session} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Open branching canvas' }));
  expect(await screen.findByText('Status: queued')).toBeVisible();
  expect(await screen.findByText('Status: completed', {}, { timeout: 5000 })).toBeVisible();
});
