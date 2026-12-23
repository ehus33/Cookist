import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { loadConnectAndInitialize } from '@stripe/connect-js/pure';
import StripeConnectPanel from './StripeConnectPanel';
import * as apiModule from '../../shared/api';

const logout = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('@stripe/connect-js/pure', () => ({
  loadConnectAndInitialize: vi.fn(() => ({ logout })),
}));
vi.mock('@stripe/react-connect-js', () => ({
  ConnectComponentsProvider: ({ children }: { children: React.ReactNode }) => children,
  ConnectAccountOnboarding: ({ onExit }: { onExit: () => void }) => <button onClick={onExit}>Exit Stripe setup</button>,
  ConnectNotificationBanner: () => null,
  ConnectPayments: () => <div>Stripe payments embed</div>,
  ConnectPayoutsList: () => <div>Stripe payout history embed</div>,
}));
const session = { actorId: 'seller', token: 'seller-token', displayName: 'Seller', roles: [] };
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it('starts Stripe only on request, refreshes the Account Session, and shows activity after setup exit', async () => {
  const api = vi.spyOn(apiModule, 'api')
    .mockResolvedValueOnce({ clientSecret: 'first-session', publishableKey: 'pk_test_fixture' })
    .mockResolvedValueOnce({ clientSecret: 'fresh-session', publishableKey: 'pk_test_fixture' });
  const { unmount } = render(<StripeConnectPanel session={session} />);
  expect(api).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Open Stripe sandbox' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Exit Stripe setup' }));
  expect(screen.getByText('Stripe payments embed')).toBeVisible();
  expect(screen.getByText('Stripe payout history embed')).toBeVisible();
  const [settings] = vi.mocked(loadConnectAndInitialize).mock.calls[0];
  await expect(settings.fetchClientSecret()).resolves.toBe('first-session');
  await expect(settings.fetchClientSecret()).resolves.toBe('fresh-session');
  expect(api).toHaveBeenNthCalledWith(2, '/api/money/connect/session', session, expect.objectContaining({ method: 'POST' }));
  unmount();
  await waitFor(() => expect(logout).toHaveBeenCalledOnce());
});

it('surfaces a rejected Account Session without starting the SDK', async () => {
  vi.spyOn(apiModule, 'api').mockRejectedValue(new Error('Stripe Connect sandbox is not enabled.'));
  render(<StripeConnectPanel session={session} />);
  fireEvent.click(screen.getByRole('button', { name: 'Open Stripe sandbox' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Stripe Connect sandbox is not enabled.');
  expect(loadConnectAndInitialize).not.toHaveBeenCalled();
});
