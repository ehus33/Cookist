import { useState } from 'react';

const storageKey = 'roolinx.dev.launch-gate';
const deploymentAccessKey = 'roolinx.dev.deployment-access';
const moneyPreviewKey = 'roolinx.dev.money-preview';

export function canPreviewMoney() {
  return canPreviewDeploymentAccess() || window.location.hostname === 'staging.trymachi.com';
}

export function readMoneyPreview(): { enabled: boolean; error: string } {
  if (!canPreviewMoney()) return { enabled: false, error: '' };
  try {
    return { enabled: window.localStorage.getItem(moneyPreviewKey) === 'on', error: '' };
  } catch {
    return { enabled: false, error: 'Browser storage is unavailable. Money preview is off.' };
  }
}

function canPreviewDeploymentAccess() {
  return import.meta.env.DEV && ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
}

export function readDeploymentAccessOverride(): { readOnly: boolean; error: string } {
  if (!canPreviewDeploymentAccess()) return { readOnly: false, error: '' };
  try {
    return { readOnly: window.localStorage.getItem(deploymentAccessKey) === 'read-only', error: '' };
  } catch {
    return { readOnly: false, error: 'Browser storage is unavailable. Regular deployment access is in use.' };
  }
}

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

export function DevFeatureFlags({ launchGateDefault, staging = false }: { launchGateDefault: boolean; staging?: boolean }) {
  const [override, setOverride] = useState(readLaunchGateOverride);
  const [deployment, setDeployment] = useState(readDeploymentAccessOverride);
  const [money, setMoney] = useState(readMoneyPreview);

  function changeMoneyPreview(enabled: boolean) {
    try {
      if (enabled) window.localStorage.setItem(moneyPreviewKey, 'on');
      else window.localStorage.removeItem(moneyPreviewKey);
      setMoney({ enabled, error: '' });
    } catch {
      setMoney(previous => ({ ...previous, error: 'Could not save this setting. No change was made.' }));
    }
  }

  function changeDeploymentAccess(readOnly: boolean) {
    try {
      if (readOnly) window.localStorage.setItem(deploymentAccessKey, 'read-only');
      else window.localStorage.removeItem(deploymentAccessKey);
      setDeployment({ readOnly, error: '' });
    } catch {
      setDeployment(previous => ({ ...previous, error: 'Could not save this setting. No change was made.' }));
    }
  }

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
    <h1>{staging ? 'Staging settings' : 'Development feature flags'}</h1>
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
    {canPreviewMoney() && <>
      <label><input type="checkbox" checked={money.enabled} onChange={event => changeMoneyPreview(event.target.checked)} /> Money preview</label>
      <p>Shows Money for signed-in users in this browser. It does not activate a financial partner or grant server access.</p>
      {money.error && <p role="alert">{money.error}</p>}
    </>}
    {canPreviewDeploymentAccess() && <>
      <label>Deployment access{' '}
        <select value={deployment.readOnly ? 'read-only' : 'regular'} onChange={event => changeDeploymentAccess(event.target.value === 'read-only')}>
          <option value="regular">Regular access</option>
          <option value="read-only">Read-only preview</option>
        </select>
      </label>
      <p>Read-only preview hides management actions. Regular access uses your actual account permissions. This setting does not grant or revoke server permissions.</p>
      {deployment.error && <p role="alert">{deployment.error}</p>}
    </>}
    <a className="app-action-link" href="/"><span aria-hidden="true">&larr;</span> Back to app</a>
  </main>;
}
