import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DeploymentAlerts, type AlertDeployment } from './DeploymentAlerts';

const session = { actorId: 'owner', token: 'test-token' };
const ready: AlertDeployment = { id: 'a'.repeat(32), name: 'Newsletter', status: 'ready', url: 'https://example.cloudfront.net', publishVersion: 1 };

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('shows current failures with recovery links and clears them when deployment records recover', () => {
  const sites: AlertDeployment[] = [
    { id: 'new', name: 'New site', status: 'failed' },
    { id: 'old', name: 'Old site', status: 'cleanup_failed' },
    { ...ready, lastUpdateError: 'The published design was not replaced.' },
    { id: 'pending', name: 'Working site', status: 'running' },
  ];
  const { rerender } = render(<DeploymentAlerts sites={sites} session={session} canCheck={false} />);
  expect(screen.getByText('3 open alerts.')).toBeVisible();
  expect(screen.getByText('New site: Deployment failed')).toBeVisible();
  expect(screen.getByText('Old site: Cleanup failed')).toBeVisible();
  expect(screen.getByText('Newsletter: Publish update failed')).toBeVisible();
  expect(screen.getByText('The published design was not replaced.')).toBeVisible();
  expect(screen.getByRole('link', { name: 'View deployment: Old site' })).toHaveAttribute('href', '#deployment-old');
  expect(screen.queryByRole('link', { name: /Working site/ })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Check public page' })).not.toBeInTheDocument();
  rerender(<DeploymentAlerts sites={[ready]} session={session} canCheck={false} />);
  expect(screen.getByText('No deployment alerts.')).toBeVisible();
});

it('distinguishes an unavailable public page from a check error and clears the alert on recovery', async () => {
  const response = (code: string) => Response.json({ error: { code, message: 'Check failed.' } }, { status: 502 });
  const fetch = vi.fn()
    .mockResolvedValueOnce(response('upstream_unavailable'))
    .mockResolvedValueOnce(response('page_unreachable'))
    .mockResolvedValueOnce(Response.json({ hasForm: false }));
  vi.stubGlobal('fetch', fetch);
  render(<DeploymentAlerts sites={[ready]} session={session} canCheck />);
  const button = screen.getByRole('button', { name: 'Check public page' });
  fireEvent.click(button);
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not run the public page check');
  expect(screen.getByText('No deployment alerts.')).toBeVisible();

  fireEvent.click(button);
  expect(await screen.findByText('Newsletter: Public page check failed')).toBeVisible();
  expect(screen.getByText('1 open alert.')).toBeVisible();
  expect(fetch).toHaveBeenLastCalledWith(`/api/deployments/${ready.id}/publish-check`, expect.objectContaining({ method: 'GET' }));

  fireEvent.click(button);
  expect(await screen.findByText(/Public page responded successfully/)).toBeVisible();
  expect(screen.getByText('No deployment alerts.')).toBeVisible();
});
