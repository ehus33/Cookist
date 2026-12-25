import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as apiModule from '../shared/api';
import { App } from './App';
import { DevFeatureFlags } from '../features/launch/DevFeatureFlags';
import { authReturnPath } from '../features/auth/Authentication';

beforeEach(() => {
  const entries = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => entries.set(key, value),
    removeItem: (key: string) => entries.delete(key),
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

it('provides sign-out for an authenticated account', () => {
  const onSignOut = vi.fn();
  render(<App authenticatedSession={{ token: 'access-token', actorId: 'user-1' }} onSignOut={onSignOut} />);
  const navigation = screen.getByRole('navigation', { name: 'Workspace' });
  expect(within(navigation).getByRole('link', { name: 'Deployments' })).toHaveAttribute('aria-current', 'page');
  expect(within(navigation).getByRole('link', { name: 'Company Agents' })).toHaveAttribute('href', '/agents');
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  expect(onSignOut).toHaveBeenCalledOnce();
});

it('keeps the worker hosting deep link through sign-in and loads eligible sites there', async () => {
  const path = '/agents/hosting';
  expect(authReturnPath(path)).toBe(path);
  expect(authReturnPath(`${path}?agent=strategist`)).toBe(`${path}?agent=strategist`);
  expect(authReturnPath(`${path}?agent=unknown`)).toBe('/');
  expect(authReturnPath(`${path}?agent=strategist&next=https://example.com`)).toBe('/');
  window.history.replaceState(null, '', path);
  vi.spyOn(apiModule, 'api').mockImplementation(async route => {
    switch (route) {
      case '/api/deployment-access':
        return { role: 'platform_owner', subscribed: true, paymentRequired: false, canList: true, canCreate: true, canDelete: true };
      case '/api/deployments':
        return [{ id: 'site-id', name: 'Published site A', region: 'us-west-2', status: 'ready', url: 'https://example.cloudfront.net' }];
      case '/api/deployments/site-id/site-worker':
        return { worker: null };
      default:
        throw new Error(`Unexpected route ${route}`);
    }
  });
  render(<App authenticatedSession={{ token: 'access-token', actorId: 'user-1' }} />);
  expect(screen.getByRole('heading', { name: 'Agent worker hosting' })).toBeVisible();
  expect(await screen.findByRole('option', { name: 'Published site A' })).toBeVisible();
  expect(await screen.findByText('Not running')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Publish worker' })).toBeEnabled();
});

it('keeps Money hidden by default and does not fetch its API from a direct link', () => {
  window.history.replaceState(null, '', '/money');
  const api = vi.spyOn(apiModule, 'api');
  render(<App authenticatedSession={{ token: 'access-token', actorId: 'user-1' }} />);
  expect(screen.getByRole('heading', { name: 'Money preview is off' })).toBeVisible();
  expect(screen.queryByRole('link', { name: 'Money' })).not.toBeInTheDocument();
  expect(api).not.toHaveBeenCalled();
});

it('opens the savings preview without requiring deployment access', async () => {
  const flags = render(<DevFeatureFlags launchGateDefault={false} />);
  fireEvent.click(screen.getByRole('checkbox', { name: 'Money preview' }));
  flags.unmount();
  window.history.replaceState(null, '', '/money');
  const api = vi.spyOn(apiModule, 'api').mockResolvedValue({ status: 'not_configured' });
  const session = { token: 'access-token', actorId: 'user-1' };

  render(<App authenticatedSession={session} />);

  expect(await screen.findByText('Partner not connected')).toBeVisible();
  expect(screen.getByRole('link', { name: 'Money' })).toHaveAttribute('aria-current', 'page');
  expect(screen.getByRole('button', { name: /Add money/ })).toBeDisabled();
  expect(api.mock.calls.map(([path]) => path)).toEqual(['/api/money/account']);
});
