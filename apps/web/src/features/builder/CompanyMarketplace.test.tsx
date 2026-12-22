import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CompanyMarketplace } from './CompanyMarketplace';
import { CompanyAgentHosting } from './CompanyAgentHosting';
import { CompanyAgents } from './CompanyAgents';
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
