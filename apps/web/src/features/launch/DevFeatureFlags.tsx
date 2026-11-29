import { useState } from 'react';

const storageKey = 'roolinx.dev.launch-gate';

function parseOverride(value: string | null) {
  return value === 'on' || value === 'off' ? value : 'default';
}

export function readLaunchGateOverride(): { value: ReturnType<typeof parseOverride>; error: string } {
  try {
    return { value: parseOverride(window.localStorage.getItem(storageKey)), error: '' };
  } catch {
    return { value: 'default', error: 'Browser storage is unavailable. The default setting is in use.' };
  }
}

export function DevFeatureFlags({ launchGateDefault }: { launchGateDefault: boolean }) {
  const [override, setOverride] = useState(readLaunchGateOverride);

  function changeOverride(value: ReturnType<typeof parseOverride>) {
    try {
      if (value === 'default') window.localStorage.removeItem(storageKey);
      else window.localStorage.setItem(storageKey, value);
      setOverride({ value, error: '' });
    } catch {
      setOverride(previous => ({ ...previous, error: 'Could not save this setting. No change was made.' }));
    }
  }

  return <main className="auth-page">
    <h1>Development feature flags</h1>
    <p>Settings are saved only in this browser for this preview address.</p>
    <label>Launch countdown{' '}
      <select value={override.value} onChange={event => changeOverride(parseOverride(event.target.value))}>
        <option value="default">Use default ({launchGateDefault ? 'On' : 'Off'})</option>
        <option value="on">On</option>
        <option value="off">Off</option>
      </select>
    </label>
    <p>When on, the countdown is shown until the scheduled launch.</p>
    {override.error && <p role="alert">{override.error}</p>}
    <a href="/">Back to app</a>
  </main>;
}
