import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { RefObject } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LandingCharacterCanvas } from './LandingCharacterCanvas';
import type { LandingCharacterScene } from './landingCharacterScene';

const mocks = vi.hoisted(() => ({ createScene: vi.fn() }));
vi.mock('./landingCharacterScene', () => ({ createLandingCharacterScene: mocks.createScene }));

beforeEach(() => {
  vi.stubGlobal('WebGL2RenderingContext', class {});
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  mocks.createScene.mockReset();
});

function setup() {
  const progress = { current: .4 };
  const sceneRef: RefObject<LandingCharacterScene | null> = { current: null };
  const onGraphics = vi.fn();
  const result = render(<LandingCharacterCanvas progress={progress} sceneRef={sceneRef} onGraphics={onGraphics} />);
  return { ...result, sceneRef, onGraphics };
}

describe('landing WebGL lifecycle', () => {
  it('adopts the current scroll position after loading and disposes the scene when leaving the landing page', async () => {
    const scene = { update: vi.fn(), dispose: vi.fn() };
    mocks.createScene.mockResolvedValue(scene);
    const { sceneRef, onGraphics, unmount } = setup();
    await waitFor(() => expect(onGraphics).toHaveBeenLastCalledWith('ready'));
    expect(sceneRef.current).toBe(scene);
    expect(scene.update).toHaveBeenCalledWith(.4);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    unmount();
    expect(sceneRef.current).toBeNull();
    expect(scene.dispose).toHaveBeenCalledOnce();
  });

  it('disposes late results without attaching a scene to an unmounted page', async () => {
    const scene = { update: vi.fn(), dispose: vi.fn() };
    let complete: ((value: LandingCharacterScene) => void) | undefined;
    mocks.createScene.mockReturnValue(new Promise(resolve => { complete = resolve; }));
    const { unmount, sceneRef } = setup();
    await waitFor(() => expect(mocks.createScene).toHaveBeenCalledOnce());
    unmount();
    await act(async () => { complete?.(scene); });
    expect(scene.dispose).toHaveBeenCalledOnce();
    expect(sceneRef.current).toBeNull();
    expect(scene.update).not.toHaveBeenCalled();
  });

  it('reports load failure and restores artwork rather than leaving a blank canvas', async () => {
    const error = new Error('Model unavailable');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.createScene.mockRejectedValue(error);
    const { onGraphics, sceneRef } = setup();
    expect(await screen.findByText('3D view unavailable. Showing character artwork.')).toHaveAttribute('role', 'status');
    expect(onGraphics).toHaveBeenLastCalledWith('unavailable');
    expect(sceneRef.current).toBeNull();
    expect(log).toHaveBeenCalledWith('Could not render the landing characters:', error);
  });

  it('cleans up a lost context and switches to artwork when reduced motion changes at runtime', async () => {
    const target = new EventTarget();
    const media = {
      matches: false,
      addEventListener: target.addEventListener.bind(target),
      removeEventListener: target.removeEventListener.bind(target),
    };
    vi.stubGlobal('matchMedia', () => media);
    const scene = { update: vi.fn(), dispose: vi.fn() };
    mocks.createScene.mockResolvedValue(scene);
    const { container, onGraphics, sceneRef } = setup();
    await waitFor(() => expect(onGraphics).toHaveBeenLastCalledWith('ready'));
    const initialCanvas = container.querySelector('canvas');
    media.matches = true;
    act(() => target.dispatchEvent(new Event('change')));
    await waitFor(() => expect(onGraphics).toHaveBeenLastCalledWith('reduced'));
    expect(scene.dispose).toHaveBeenCalledOnce();
    expect(sceneRef.current).toBeNull();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    media.matches = false;
    act(() => target.dispatchEvent(new Event('change')));
    await waitFor(() => expect(onGraphics).toHaveBeenLastCalledWith('ready'));
    expect(container.querySelector('canvas')).not.toBe(initialCanvas);
    expect(mocks.createScene).toHaveBeenLastCalledWith(container.querySelector('canvas'), expect.any(Function));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    fireEvent(container.querySelector('canvas')!, new Event('webglcontextlost', { cancelable: true }));
    expect(onGraphics).toHaveBeenLastCalledWith('unavailable');
    expect(sceneRef.current).toBeNull();
    expect(log).toHaveBeenCalledOnce();
  });

  it('does not import or load the 3D scene when WebGL is unavailable or reduced motion is enabled', () => {
    vi.stubGlobal('WebGL2RenderingContext', undefined);
    const { onGraphics, unmount } = setup();
    expect(onGraphics).toHaveBeenLastCalledWith('unavailable');
    expect(mocks.createScene).not.toHaveBeenCalled();
    unmount();
    vi.stubGlobal('WebGL2RenderingContext', class {});
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    const reduced = setup();
    expect(reduced.onGraphics).toHaveBeenLastCalledWith('reduced');
    expect(mocks.createScene).not.toHaveBeenCalled();
  });
});
