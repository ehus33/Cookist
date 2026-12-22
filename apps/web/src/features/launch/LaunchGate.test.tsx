import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LaunchGate } from './LaunchGate';
import { LaunchArtwork } from './LaunchArtwork';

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
  window.history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('LaunchGate', () => {
  it('shows the decorative coming-soon artwork without the old labels', () => {
    const { container } = render(<LaunchArtwork />);
    expect(container.querySelector('.launch-art')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByText('Coming soon...')).toBeInTheDocument();
    expect(screen.queryByText('R/01')).not.toBeInTheDocument();
    expect(screen.queryByText('Flight test / 2027')).not.toBeInTheDocument();
  });

  it.each([
    { dev: false, flag: undefined },
    { dev: true, flag: 'true' },
  ])('reveals the app at midnight Pacific with DEV=$dev and flag=$flag', ({ dev, flag }) => {
    vi.stubEnv('DEV', dev);
    vi.stubEnv('VITE_LAUNCH_GATE_ENABLED', flag);
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-01-04T07:59:58.500Z'));
    const app = vi.fn(() => <button>Sign in</button>);
    const App = app;
    render(<LaunchGate beforeLaunch={<button>Create an account</button>}><App /></LaunchGate>);

    const timer = screen.getByRole('timer', { name: 'Time until launch' });
    expect(within(timer).getByText('02')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Create an account' })).toBeVisible();
    expect(app).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(1499));
    expect(within(timer).getByText('01')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Sign in' })).not.toBeInTheDocument();

    act(() => vi.advanceTimersByTime(1));
    expect(screen.queryByRole('timer')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create an account' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeVisible();
  });

  it.each([
    { dev: true, flag: undefined },
    { dev: false, flag: 'false' },
  ])('skips the countdown and pre-launch signup with DEV=$dev and flag=$flag', ({ dev, flag }) => {
    vi.stubEnv('DEV', dev);
    vi.stubEnv('VITE_LAUNCH_GATE_ENABLED', flag);
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-01-04T07:59:58.500Z'));
    render(<LaunchGate beforeLaunch={<button>Create an account</button>}><button>Sign in</button></LaunchGate>);
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeVisible();
    expect(screen.queryByRole('timer')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create an account' })).not.toBeInTheDocument();
  });

  it('shows the app immediately on visits after launch', () => {
    vi.stubEnv('VITE_LAUNCH_GATE_ENABLED', 'true');
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-01-05T00:00:00Z'));
    render(<LaunchGate><button>Sign in</button></LaunchGate>);
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeVisible();
    expect(screen.queryByRole('timer')).not.toBeInTheDocument();
  });

  it('applies and remembers a development override until reset', () => {
    vi.stubEnv('DEV', true);
    vi.stubEnv('VITE_LAUNCH_GATE_ENABLED', undefined);
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-01-03T08:00:00Z'));
    const app = <LaunchGate><button>Sign in</button></LaunchGate>;
    const visit = (path: string) => {
      cleanup();
      window.history.replaceState(null, '', path);
      render(app);
    };

    visit('/feature-flags');
    expect(screen.getByRole('link', { name: 'Back to app' })).toHaveAttribute('href', '/');
    expect(screen.queryByRole('button', { name: 'Sign in' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox', { name: 'Launch countdown' }), { target: { value: 'on' } });
    visit('/');
    expect(screen.getByRole('timer')).toBeVisible();
    expect(screen.queryByText(/feature flags/i)).not.toBeInTheDocument();

    visit('/feature-flags');
    const setting = screen.getByRole('combobox', { name: 'Launch countdown' });
    expect(setting).toHaveValue('on');
    fireEvent.change(setting, { target: { value: 'default' } });
    visit('/');
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeVisible();
    expect(screen.queryByRole('timer')).not.toBeInTheDocument();
  });

  it('lets staging testers turn the countdown off and back on in their browser', () => {
    vi.stubEnv('DEV', false);
    vi.stubEnv('VITE_LAUNCH_GATE_ENABLED', undefined);
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-01-03T08:00:00Z'));
    const visit = (path: string) => {
      cleanup();
      vi.stubGlobal('location', new URL(path, 'https://staging.trymachi.com'));
      render(<LaunchGate><button>Sign in</button></LaunchGate>);
    };

    visit('/');
    expect(screen.getByRole('timer')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Staging settings' })).toHaveAttribute('href', '/feature-flags');

    visit('/feature-flags');
    expect(screen.getByRole('heading', { name: 'Staging settings' })).toBeVisible();
    expect(screen.queryByRole('combobox', { name: 'Deployment access' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox', { name: 'Launch countdown' }), { target: { value: 'off' } });

    visit('/');
    expect(screen.queryByRole('timer')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Staging settings' })).toBeVisible();

    visit('/feature-flags');
    const setting = screen.getByRole('combobox', { name: 'Launch countdown' });
    expect(setting).toHaveValue('off');
    fireEvent.change(setting, { target: { value: 'on' } });
    visit('/');
    expect(screen.getByRole('timer')).toBeVisible();
  });

  it('ignores browser overrides and hides the portal on the production hostname', () => {
    vi.stubEnv('DEV', false);
    vi.stubEnv('VITE_LAUNCH_GATE_ENABLED', undefined);
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-01-03T08:00:00Z'));
    vi.stubGlobal('location', new URL('https://trymachi.com/feature-flags'));
    window.localStorage.setItem('roolinx.dev.launch-gate', 'off');
    render(<LaunchGate><button>Sign in</button></LaunchGate>);
    expect(screen.getByRole('timer')).toBeVisible();
    expect(screen.queryByText('Development feature flags')).not.toBeInTheDocument();
    expect(screen.queryByText('Staging settings')).not.toBeInTheDocument();
  });
});
