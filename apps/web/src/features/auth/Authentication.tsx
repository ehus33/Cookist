import { useEffect, useRef, useState } from 'react';
import { UserManager, WebStorageStateStore } from 'oidc-client-ts';
import type { User } from 'oidc-client-ts';
import { App } from '../../app/App';
import { api, errorMessage } from '../../shared/api';
import { isSession } from '../../shared/domain';
import { deploymentCRMId, deploymentCRMPath, deploymentLaunchPath, launchDeploymentId } from '../../shared/launchRoute';
import type { Session } from '../../shared/types';
import { LegalFooter } from '../legal/LegalFooter';
import { companyAgentHostingPath, companyAgentWorkspacePath, isCompanyPackage } from '../builder/companyPackages';
import { Signup } from './Signup';
import { Landing } from './Landing';

type Settings = { issuer: string; clientId: string; domain: string; amazon: boolean; entraProvider: string };
let callback: Promise<User> | undefined;

function settings(): Settings | null {
  const { VITE_AUTH_MODE, VITE_COGNITO_ISSUER, VITE_COGNITO_CLIENT_ID, VITE_COGNITO_DOMAIN,
    VITE_COGNITO_AMAZON_ENABLED, VITE_COGNITO_ENTRA_PROVIDER } = import.meta.env;
  if (!VITE_AUTH_MODE || VITE_AUTH_MODE === 'demo') {
    if (VITE_COGNITO_ISSUER || VITE_COGNITO_CLIENT_ID || VITE_COGNITO_DOMAIN
      || VITE_COGNITO_AMAZON_ENABLED === 'true' || VITE_COGNITO_ENTRA_PROVIDER) {
      throw new Error('Cognito configuration requires VITE_AUTH_MODE=cognito.');
    }
    return null;
  }
  if (VITE_AUTH_MODE !== 'cognito'
    || !/^https:\/\/cognito-idp\.[a-z0-9-]+\.amazonaws\.com\/[a-z0-9-]+_[A-Za-z0-9]+$/.test(VITE_COGNITO_ISSUER ?? '')
    || !/^[A-Za-z0-9]+$/.test(VITE_COGNITO_CLIENT_ID ?? '')
    || !/^https:\/\/[a-z0-9-]+\.auth\.[a-z0-9-]+\.amazoncognito\.com$/.test(VITE_COGNITO_DOMAIN ?? '')
    || !['', 'true', 'false'].includes(VITE_COGNITO_AMAZON_ENABLED ?? '')
    || (VITE_COGNITO_ENTRA_PROVIDER && !/^[A-Za-z0-9._-]{1,32}$/.test(VITE_COGNITO_ENTRA_PROVIDER))) {
    throw new Error('Invalid Cognito configuration. Contact the administrator.');
  }
  return { issuer: VITE_COGNITO_ISSUER, clientId: VITE_COGNITO_CLIENT_ID, domain: VITE_COGNITO_DOMAIN,
    amazon: VITE_COGNITO_AMAZON_ENABLED === 'true', entraProvider: VITE_COGNITO_ENTRA_PROVIDER ?? '' };
}

function readConfig() {
  try { return { value: settings(), error: '' }; }
  catch (error) { return { value: null, error: errorMessage(error) }; }
}

export function authReturnPath(state: unknown): string {
  if (typeof state === 'string' && state.startsWith(`${companyAgentHostingPath}?`)) {
    const params = new URLSearchParams(state.slice(companyAgentHostingPath.length + 1));
    const agent = params.get('agent');
    if ([...params.keys()].length === 1 && isCompanyPackage(agent)) return `${companyAgentHostingPath}?agent=${encodeURIComponent(agent)}`;
    if ([...params.keys()].length === 2 && isCompanyPackage(agent) && params.get('checkout') === '1') {
      return `${companyAgentHostingPath}?agent=${encodeURIComponent(agent)}&checkout=1`;
    }
    return '/';
  }
  const id = launchDeploymentId(state);
  const crmId = deploymentCRMId(state);
  return id ? deploymentLaunchPath(id) : crmId ? deploymentCRMPath(crmId)
    : state === '/crm' || state === '/money' || state === companyAgentWorkspacePath || state === companyAgentHostingPath ? state : '/';
}

function isSignupEnabled() {
  return import.meta.env.VITE_COGNITO_SIGNUP_ENABLED === 'true';
}

export function PrelaunchSignup({ showUnavailable = false }: { showUnavailable?: boolean } = {}) {
  const [config] = useState(readConfig);
  const dialog = useRef<HTMLDialogElement>(null);
  if (!isSignupEnabled() || (!config.error && !config.value)) {
    return showUnavailable ? <div className="launch-signup">
      <button type="button" className="auth-cta" disabled aria-describedby="launch-signup-unavailable">Create an account</button>
      <p id="launch-signup-unavailable">Account creation isn’t enabled on this build. You can still join the waitlist.</p>
    </div> : null;
  }
  if (config.error) return <p role="alert">{config.error}</p>;
  if (!config.value) return null;
  return <div className="launch-signup">
    <button className="auth-cta" type="button" aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>
      Create an account
    </button>
    <dialog ref={dialog} className="launch-signup-dialog" aria-label="Roolinx signup" onKeyDown={event => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        event.currentTarget.close();
      }
    }}>
      <button className="launch-signup-close" type="button" onClick={() => dialog.current?.close()}>Close signup</button>
      <Signup issuer={config.value.issuer} clientId={config.value.clientId} />
      <LegalFooter />
    </dialog>
  </div>;
}

function makeManager(config: Settings) {
  return new UserManager({
    authority: config.issuer,
    client_id: config.clientId,
    redirect_uri: `${location.origin}/auth/callback`,
    response_type: 'code',
    scope: 'openid email',
    automaticSilentRenew: false,
    userStore: new WebStorageStateStore({ store: sessionStorage }),
    stateStore: new WebStorageStateStore({ store: sessionStorage }),
  });
}

async function checkedSession(user: User): Promise<Session> {
  if (user.expired || !user.access_token) throw new Error('Your session expired. Please sign in again.');
  const identity = await api<unknown>('/api/me', { token: user.access_token, actorId: '' });
  if (!identity || typeof identity !== 'object') throw new Error('The server returned an invalid account.');
  const session: unknown = { ...identity, token: user.access_token };
  if (!isSession(session) || !session.actorId) throw new Error('The server returned an invalid account.');
  return session;
}

export function Authentication() {
  const [config] = useState(readConfig);
  const [manager] = useState(() => config.value ? makeManager(config.value) : null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(!!manager);
  const [error, setError] = useState(config.error);
  const [signupOpen, setSignupOpen] = useState(false);
  const signInDialog = useRef<HTMLDialogElement>(null);
  const signupEnabled = isSignupEnabled();
  const entraProvider = config.value?.entraProvider ?? '';
  const [startup] = useState(() => manager && (location.pathname === '/auth/callback'
    ? (callback ??= manager.signinRedirectCallback().then(user => {
      history.replaceState(null, '', authReturnPath(user.state));
      return user;
    }, cause => {
      history.replaceState(null, '', '/');
      throw cause;
    }))
    : manager.getUser()));

  useEffect(() => {
    if (!manager || !startup) return;
    let active = true;
    let generation = 0;
    const accept = async (user: User | null) => {
      const current = ++generation;
      try {
        const next = user ? await checkedSession(user) : null;
        if (active && current === generation) { setSession(next); setError(''); }
      } catch (cause) {
        if (active && current === generation) { setSession(null); setError(errorMessage(cause)); }
      } finally {
        if (active && current === generation) setLoading(false);
      }
    };
    const onUser = (user: User) => { void accept(user); };
    const onExpired = () => { void accept(null); };
    const onRenewError = (cause: Error) => {
      if (active) {
        generation++;
        setSession(null); setLoading(false); setError(`Session renewal failed: ${errorMessage(cause)}`);
      }
    };
    manager.events.addUserLoaded(onUser);
    manager.events.addUserUnloaded(onExpired);
    manager.events.addAccessTokenExpired(onExpired);
    manager.events.addSilentRenewError(onRenewError);
    startup.then(user => {
      if (active) { manager.startSilentRenew(); void accept(user); }
    })
      .catch(cause => { if (active) { setError(errorMessage(cause)); setLoading(false); } });
    return () => {
      active = false;
      manager.events.removeUserLoaded(onUser);
      manager.events.removeUserUnloaded(onExpired);
      manager.events.removeAccessTokenExpired(onExpired);
      manager.events.removeSilentRenewError(onRenewError);
      manager.stopSilentRenew();
    };
  }, [manager, startup]);

  async function signOut() {
    if (!manager || !config.value) return;
    try {
      await manager.revokeTokens(['refresh_token']);
      await manager.removeUser();
      const url = new URL(`${config.value.domain}/logout`);
      url.searchParams.set('client_id', config.value.clientId);
      url.searchParams.set('logout_uri', `${location.origin}/`);
      location.assign(url.href);
    } catch (cause) { setError(`Could not sign out: ${errorMessage(cause)}`); }
  }

  function startSignIn(provider?: string) {
    setSignupOpen(false);
    setError('');
    const agent = new URLSearchParams(location.search).get('agent');
    const checkout = new URLSearchParams(location.search).get('checkout') === '1';
    const returnPath = authReturnPath(location.pathname === companyAgentHostingPath && isCompanyPackage(agent)
      ? `${companyAgentHostingPath}?agent=${encodeURIComponent(agent)}${checkout ? '&checkout=1' : ''}` : location.pathname);
    const request = provider
      ? manager?.signinRedirect({ ...(returnPath !== '/' ? { state: returnPath } : {}), extraQueryParams: { identity_provider: provider } })
      : returnPath !== '/' ? manager?.signinRedirect({ state: returnPath }) : manager?.signinRedirect();
    void request?.catch(cause => setError(errorMessage(cause)));
  }

  function signIn() {
    if ((config.value?.amazon || config.value?.entraProvider) && signInDialog.current) {
      signInDialog.current.showModal();
    } else {
      startSignIn();
    }
  }

  if (config.error) return <main className="auth-page"><h1>Roolinx unavailable</h1><p role="alert">{config.error}</p></main>;
  if (!manager) return <App />;
  if (loading) return <main className="auth-page"><p role="status">Checking your account...</p></main>;
  if (!session && signupEnabled && signupOpen && config.value) {
    return <Signup issuer={config.value.issuer} clientId={config.value.clientId} onSignIn={() => startSignIn()} onBack={() => setSignupOpen(false)} />;
  }
  if (!session) return <>
    <Landing error={error} onSignIn={signIn} onSignUp={signupEnabled ? () => setSignupOpen(true) : undefined} />
    {(config.value?.amazon || config.value?.entraProvider) && <dialog ref={signInDialog} className="federated-signin"
      aria-labelledby="federated-signin-title">
      <button type="button" className="federated-signin-close" onClick={() => signInDialog.current?.close()}>Close</button>
      <h2 id="federated-signin-title">Welcome</h2>
      <p>Sign in to continue to Roolinx.</p>
      {config.value.amazon && <button type="button" onClick={() => { signInDialog.current?.close(); startSignIn('LoginWithAmazon'); }}>
        Continue with Amazon
      </button>}
      {entraProvider && <button type="button" onClick={() => { signInDialog.current?.close(); startSignIn(entraProvider); }}>
        Continue with Microsoft Entra
      </button>}
      <button type="button" onClick={() => { signInDialog.current?.close(); startSignIn(); }}>Other sign-in options</button>
    </dialog>}
  </>;
  return <App authenticatedSession={session} onSignOut={() => void signOut()} authError={error} />;
}
