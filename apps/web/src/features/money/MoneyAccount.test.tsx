import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MoneyAccount } from './MoneyAccount';
import * as apiModule from '../../shared/api';

const session = { actorId: 'owner-a', token: 'token-a', displayName: 'Owner', roles: [] };
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllEnvs(); });

it('explains that no account or funds exist until a bank partner is connected', async () => {
  const api = vi.spyOn(apiModule, 'api').mockResolvedValue({ status: 'not_configured' });
  render(<MoneyAccount session={session} />);
  expect(await screen.findByText(/No account is open, no deposits are accepted, and no money is held or earning interest/)).toHaveAttribute('role', 'status');
  expect(screen.getByText('Partner not connected')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Plan for deposits, interest, and subscriptions.' })).toBeInTheDocument();
  expect(api).toHaveBeenCalledWith('/api/money/account', session, expect.objectContaining({ signal: expect.any(AbortSignal) }));
  expect(screen.getByRole('button', { name: /Add money/ })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Available after partner setup' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Optional · not enabled' })).toBeDisabled();
  expect(screen.getByText('No activity yet')).toBeInTheDocument();
  expect(screen.queryByText(/\$\d/)).not.toBeInTheDocument();
});

it('reports account availability failures instead of presenting a success-shaped fallback', async () => {
  vi.spyOn(apiModule, 'api').mockRejectedValue(new Error('identity service unavailable'));
  render(<MoneyAccount session={session} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not check account status: identity service unavailable');
});

it('shows provider-reported balances only for an active account', async () => {
  vi.spyOn(apiModule, 'api').mockResolvedValue({
    status: 'active', currency: 'USD', availableCents: 12500, pendingCents: 500, postedInterestCents: 32,
  });
  render(<MoneyAccount session={session} />);
  expect(await screen.findByText('$125.00')).toBeInTheDocument();
  expect(screen.getByText('$5.00')).toBeInTheDocument();
  expect(screen.getByText('$0.32')).toBeInTheDocument();
});
