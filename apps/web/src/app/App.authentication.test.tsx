import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import * as apiModule from '../shared/api';
import { App } from './App';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

it('provides sign-out for an authenticated account', () => {
  const onSignOut = vi.fn();
  render(<App authenticatedSession={{ token: 'access-token', actorId: 'user-1' }} onSignOut={onSignOut} />);
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  expect(onSignOut).toHaveBeenCalledOnce();
});

it('opens the savings preview without requiring deployment access', async () => {
  window.history.replaceState(null, '', '/money');
  const api = vi.spyOn(apiModule, 'api').mockResolvedValue({ status: 'not_configured' });
  const session = { token: 'access-token', actorId: 'user-1' };

  render(<App authenticatedSession={session} />);

  expect(await screen.findByText('Partner not connected')).toBeVisible();
  expect(screen.getByRole('button', { name: /Add money/ })).toBeDisabled();
  expect(api.mock.calls.map(([path]) => path)).toEqual(['/api/money/account']);
});
