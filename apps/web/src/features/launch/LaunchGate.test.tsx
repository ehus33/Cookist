import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LaunchGate } from './LaunchGate';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('LaunchGate', () => {
  it('updates the countdown and reveals the app without a reload at midnight Pacific', () => {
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

  it('shows the app immediately on visits after launch', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-01-05T00:00:00Z'));
    render(<LaunchGate><button>Sign in</button></LaunchGate>);
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeVisible();
    expect(screen.queryByRole('timer')).not.toBeInTheDocument();
  });
});
