import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { AppRoutes } from './AppRoutes';

vi.mock('../features/auth/Authentication', () => ({
  Authentication: () => <h1>Application authentication</h1>,
  PrelaunchSignup: () => <button>Prelaunch sign up</button>,
}));
vi.mock('../features/launch/PrelaunchWaitlist', () => ({
  PrelaunchWaitlist: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock('../features/builder/SampleSite', () => ({ SampleSite: () => <h1>Sample editor</h1> }));
vi.mock('../features/builder/CompanyMarketplace', () => ({ CompanyMarketplace: () => <h1>Agent marketplace</h1> }));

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
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

it('opens the staging welcome preview despite the countdown and links back to the workspace', () => {
  const assign = vi.fn();
  vi.stubGlobal('location', Object.assign(new URL('https://staging.trymachi.com/welcome/'), { assign }));
  vi.stubEnv('DEV', false);
  vi.stubEnv('VITE_LAUNCH_GATE_ENABLED', 'true');
  render(<AppRoutes />);

  expect(screen.getByRole('heading', { name: 'Build a site. Deploy to AWS.' })).toBeVisible();
  expect(screen.queryByRole('timer')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Sign in' })).not.toBeInTheDocument();
  fireEvent.click(screen.getAllByRole('button', { name: 'Open workspace' })[0]);
  expect(assign).toHaveBeenCalledWith('/');

  const navigation = screen.getByRole('navigation', { name: 'Staging navigation' });
  expect(within(navigation).getByRole('link', { name: 'Welcome' })).toHaveAttribute('aria-current', 'page');
  expect(within(navigation).getByRole('link', { name: 'Workspace' })).toHaveAttribute('href', '/');
  expect(within(navigation).getByRole('link', { name: 'Staging settings' })).toHaveAttribute('href', '/feature-flags');
  const logout = within(navigation).getByRole('button', { name: 'Sign out of staging' }).closest('form');
  expect(logout).toHaveAttribute('method', 'post');
  expect(logout).toHaveAttribute('action', '/staging/logout');
});

it('allows a local welcome preview without exposing staging logout', () => {
  vi.stubGlobal('location', new URL('http://localhost:5173/welcome'));
  vi.stubEnv('DEV', true);
  render(<AppRoutes />);
  expect(screen.getByRole('heading', { name: 'Build a site. Deploy to AWS.' })).toBeVisible();
  expect(screen.queryByRole('navigation', { name: 'Staging navigation' })).not.toBeInTheDocument();
});

it('publishes stable public privacy and terms routes', () => {
  vi.stubEnv('DEV', false);
  vi.stubEnv('VITE_LAUNCH_GATE_ENABLED', 'true');

  vi.stubGlobal('location', new URL('https://trymachi.com/privacy'));
  const privacy = render(<AppRoutes />);
  expect(screen.getByRole('heading', { name: 'Privacy Policy', level: 1 })).toBeVisible();
  expect(screen.getByText(/This Privacy Policy describes the Roolinx workspace/)).toBeVisible();
  privacy.unmount();

  vi.stubGlobal('location', new URL('https://trymachi.com/terms'));
  render(<AppRoutes />);
  expect(screen.getByRole('heading', { name: 'Terms of Service', level: 1 })).toBeVisible();
  expect(screen.getByText(/These Terms of Service apply to the Roolinx workspace/)).toBeVisible();
});

it.each([
  ['true', 'Roolinx is almost here.'],
  ['false', 'Application authentication'],
])('preserves the production launch gate with enabled=%s instead of exposing the preview', (flag, heading) => {
  vi.stubGlobal('location', new URL('https://trymachi.com/welcome'));
  vi.stubEnv('DEV', false);
  vi.stubEnv('VITE_LAUNCH_GATE_ENABLED', flag);
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-23T08:00:00Z'));
  render(<AppRoutes />);
  expect(screen.getByRole('heading', { name: heading })).toBeVisible();
  expect(screen.queryByRole('heading', { name: 'Build a site. Deploy to AWS.' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Sign out of staging' })).not.toBeInTheDocument();
  expect(screen.queryByRole('navigation', { name: 'Legal' }) !== null).toBe(flag === 'false');
});

it.each([
  ['/', 'Roolinx is almost here.'],
  ['/demo', 'Sample editor'],
  ['/agents', 'Agent marketplace'],
  ['/feature-flags', 'Staging settings'],
])('preserves %s with staging navigation', (path, heading) => {
  vi.stubGlobal('location', new URL(path, 'https://staging.trymachi.com'));
  vi.stubEnv('DEV', false);
  vi.stubEnv('VITE_LAUNCH_GATE_ENABLED', 'true');
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-23T08:00:00Z'));
  render(<AppRoutes />);
  expect(screen.getByRole('heading', { name: heading })).toBeVisible();
  expect(screen.getByRole('navigation', { name: 'Staging navigation' })).toBeVisible();
  expect(screen.getAllByRole('link', { name: 'Staging settings' })).toHaveLength(1);
});
