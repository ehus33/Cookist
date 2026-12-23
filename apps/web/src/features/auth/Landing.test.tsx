import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Landing } from './Landing';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('signed-out scroll experience', () => {
  it('rotates all five characters reversibly, highlights the front word, and assembles the integration field', () => {
    let queued: FrameRequestCallback | undefined;
    vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => { queued = callback; return 1; }));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    vi.stubGlobal('innerHeight', 800);
    vi.stubGlobal('innerWidth', 1200);
    const scrollTo = vi.fn();
    vi.stubGlobal('scrollTo', scrollTo);
    const onSignIn = vi.fn();
    const { container, unmount } = render(<Landing error="" onSignIn={onSignIn} />);
    const journey = container.querySelector<HTMLElement>('.landing-journey')!;
    const field = container.querySelector<HTMLElement>('.landing-connections')!;
    const orbit = screen.getByRole('group', { name: 'Five ways to bring your ideas to life' });
    Object.defineProperty(orbit, 'clientWidth', { value: 1000 });
    let top = 0;
    vi.spyOn(journey, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, top, 1200, 2800));
    vi.spyOn(field, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, top + 2800, 1200, 1600));
    const draw = () => act(() => { const callback = queued; queued = undefined; callback?.(0); });
    draw();
    const figures = within(orbit).getAllByRole('figure');
    const initialPose = figures[0].style.transform;
    expect(figures).toHaveLength(5);
    expect(screen.getByRole('button', { name: 'Explore Imagine' })).toHaveAttribute('aria-pressed', 'true');
    const aws = screen.getByRole('img', { name: 'AWS' }).closest('li')!;
    const scatteredPose = aws.style.transform;

    top = -800;
    fireEvent.scroll(window);
    fireEvent.scroll(window);
    expect(queued).toBeDefined();
    draw();
    expect(figures[0].style.transform).not.toBe(initialPose);
    expect(screen.getByRole('button', { name: 'Explore Deploy' })).toHaveAttribute('aria-pressed', 'true');
    expect(figures[2].style.zIndex).toBe('30');
    fireEvent.click(screen.getByRole('button', { name: 'Explore Connect' }));
    expect(scrollTo).toHaveBeenCalledWith({ top: 400, behavior: 'smooth' });
    expect(onSignIn).not.toHaveBeenCalled();

    top = -3600;
    fireEvent.scroll(window);
    draw();
    expect(aws.style.transform).not.toBe(scatteredPose);
    expect(aws.style.transform).toBe('translate3d(0px,0px,0) rotate(0deg)');
    top = 0;
    fireEvent.scroll(window);
    draw();
    expect(figures[0].style.transform).toBe(initialPose);
    expect(aws.style.transform).toBe(scatteredPose);
    fireEvent.scroll(window);
    unmount();
    expect(cancelAnimationFrame).toHaveBeenCalledWith(1);
  });

  it('does not schedule scroll animation with reduced motion and can re-enable it without remounting', () => {
    let reduced = true;
    const motionListeners = new Set<() => void>();
    vi.stubGlobal('matchMedia', vi.fn(() => ({
      get matches() { return reduced; },
      addEventListener: (_event: string, callback: () => void) => motionListeners.add(callback),
      removeEventListener: (_event: string, callback: () => void) => motionListeners.delete(callback),
    })));
    const requestFrame = vi.fn(() => 1);
    vi.stubGlobal('requestAnimationFrame', requestFrame);
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    const { unmount } = render(<Landing error="" onSignIn={vi.fn()} />);
    expect(screen.getAllByRole('figure')).toHaveLength(5);
    expect(screen.getByRole('list', { name: 'Tools in the Roolinx stack' }).children).toHaveLength(12);
    fireEvent.scroll(window);
    expect(requestFrame).not.toHaveBeenCalled();
    reduced = false;
    act(() => motionListeners.forEach(listener => listener()));
    expect(requestFrame).toHaveBeenCalledOnce();
    unmount();
    expect(motionListeners.size).toBe(0);
  });

  it('identifies integrations with locally served product logos and retains their descriptions', () => {
    render(<Landing error="" onSignIn={vi.fn()} />);
    const stack = screen.getByRole('list', { name: 'Tools in the Roolinx stack' });
    const logos = within(stack).getAllByRole('img');
    expect(logos).toHaveLength(12);
    for (const logo of logos) {
      expect(logo).toHaveAccessibleName();
      expect(logo.getAttribute('src')).toMatch(/^\/landing\/integrations\/[\w-]+\.svg$/);
    }
    expect(within(stack).getByRole('img', { name: 'CloudFront' }).closest('li')).toHaveTextContent('Deliver your site globally');
    expect(within(stack).getByRole('img', { name: 'S3' }).closest('li')).toHaveTextContent('Host static site files');
    expect(within(stack).queryByText('CloudFront')).not.toBeInTheDocument();
    expect(within(stack).queryByText('S3')).not.toBeInTheDocument();
  });

  it('preserves signup, sign-in, samples, marketplace navigation, and visible authentication errors', () => {
    const onSignIn = vi.fn();
    const onSignUp = vi.fn();
    render(<Landing error="Your session expired. Please sign in again." onSignIn={onSignIn} onSignUp={onSignUp} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Your session expired.');
    expect(screen.getByRole('link', { name: 'Try a sample site' })).toHaveAttribute('href', '/demo');
    expect(screen.getByRole('link', { name: 'Company Agents' })).toHaveAttribute('href', '/agents');
    fireEvent.click(screen.getByRole('button', { name: 'Create an account' }));
    expect(onSignUp).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: 'Get started' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(onSignIn).toHaveBeenCalledOnce();
  });
});
