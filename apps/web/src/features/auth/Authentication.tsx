import { useEffect, useState } from 'react';
import { UserManager, WebStorageStateStore } from 'oidc-client-ts';
import type { User } from 'oidc-client-ts';
import { App } from '../../app/App';
import { api, errorMessage } from '../../shared/api';
import { isSession } from '../../shared/domain';
import type { Session } from '../../shared/types';
import { Signup } from './Signup';

type Settings = { issuer: string; clientId: string; domain: string };
let callback: Promise<User> | undefined;

function settings(): Settings | null {
  const { VITE_AUTH_MODE, VITE_COGNITO_ISSUER, VITE_COGNITO_CLIENT_ID, VITE_COGNITO_DOMAIN } = import.meta.env;
  if (!VITE_AUTH_MODE || VITE_AUTH_MODE === 'demo') {
    if (VITE_COGNITO_ISSUER || VITE_COGNITO_CLIENT_ID || VITE_COGNITO_DOMAIN) {
      throw new Error('Cognito configuration requires VITE_AUTH_MODE=cognito.');
    }
    return null;
  }
  if (VITE_AUTH_MODE !== 'cognito'
    || !/^https:\/\/cognito-idp\.[a-z0-9-]+\.amazonaws\.com\/[a-z0-9-]+_[A-Za-z0-9]+$/.test(VITE_COGNITO_ISSUER ?? '')
    || !/^[A-Za-z0-9]+$/.test(VITE_COGNITO_CLIENT_ID ?? '')
    || !/^https:\/\/[a-z0-9-]+\.auth\.[a-z0-9-]+\.amazoncognito\.com$/.test(VITE_COGNITO_DOMAIN ?? '')) {
    throw new Error('Invalid Cognito configuration. Contact the administrator.');
  }
  return { issuer: VITE_COGNITO_ISSUER, clientId: VITE_COGNITO_CLIENT_ID, domain: VITE_COGNITO_DOMAIN };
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
  const [config] = useState(() => {
    try { return { value: settings(), error: '' }; }
    catch (error) { return { value: null, error: errorMessage(error) }; }
  });
  const [manager] = useState(() => config.value ? makeManager(config.value) : null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(!!manager);
  const [error, setError] = useState(config.error);
  const [signupOpen, setSignupOpen] = useState(false);
  const signupEnabled = import.meta.env.VITE_COGNITO_SIGNUP_ENABLED === 'true';
  const [startup] = useState(() => manager && (location.pathname === '/auth/callback'
    ? (callback ??= manager.signinRedirectCallback().finally(() => {
      history.replaceState(null, '', '/');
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

  function signIn() {
    setSignupOpen(false);
    setError('');
    void manager?.signinRedirect().catch(cause => setError(errorMessage(cause)));
  }

  if (config.error) return <main className="auth-page"><h1>Roolinx unavailable</h1><p role="alert">{config.error}</p></main>;
  if (!manager) return <App />;
  if (loading) return <main className="auth-page"><p role="status">Checking your account...</p></main>;
  if (!session && signupEnabled && signupOpen && config.value) {
    return <Signup issuer={config.value.issuer} clientId={config.value.clientId} onSignIn={signIn} onBack={() => setSignupOpen(false)} />;
  }
  if (!session) return <main className="auth-landing">
    <header className="auth-wordmark">
      <img src="/roolinx-mascot.svg" width={44} height={44} alt="Roolinx catgirl mascot" />
      <div><strong>Roolinx</strong><span>By Machi</span></div>
    </header>
    <div className="auth-hero">
      <div className="auth-intro">
        <p className="auth-eyebrow">Cloud deployment workspace</p>
        <h1>From draft <em>to deployed.</em></h1>
        <p className="auth-lede">Configure, launch, and manage deployments in your AWS account from one workspace.</p>
        {error && <p className="auth-signin-error" role="alert">{error}</p>}
        <div className="form-actions auth-actions">
          <button className="auth-cta" type="button" onClick={signIn}>
            {signupEnabled ? 'Sign in' : 'Sign in or sign up'} <span aria-hidden="true">&rarr;</span>
          </button>
          {signupEnabled && <button className="auth-cta" type="button" onClick={() => setSignupOpen(true)}>Create an account</button>}
        </div>
      </div>
      <div className="auth-flight" aria-hidden="true">
        <span className="auth-flight-label">DEPLOYMENT PATH</span>
        <svg viewBox="0 0 420 340" fill="none">
          <ellipse cx="210" cy="170" rx="157" ry="62" transform="rotate(-32 210 170)" stroke="#a294e4" strokeOpacity=".6" />
          <ellipse cx="210" cy="170" rx="173" ry="91" transform="rotate(-32 210 170)" stroke="#a294e4" strokeOpacity=".27" />
          <circle cx="210" cy="170" r="115" stroke="#a294e4" strokeOpacity=".25" strokeDasharray="3 7" />
          <circle cx="343" cy="86" r="6" fill="#d9caff" />
          <circle cx="90" cy="259" r="4" fill="#a4ebdc" />
          <path d="M296 233v14m-7-7h14M127 76v12m-6-6h12" stroke="#d9caff" strokeWidth="2" strokeLinecap="round" />
          <rect x="162" y="122" width="96" height="96" rx="25" fill="#251c44" stroke="#bfa9fa" strokeWidth="2" />
          <path d="m187 172 23-22 23 22m-23-21v39" stroke="#ebe0ff" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <div className="auth-flight-steps"><span>01 Configure</span><span>02 Deploy</span><span>03 Manage</span></div>
      </div>
    </div>
  </main>;
  return <App authenticatedSession={session} onSignOut={() => void signOut()} authError={error} />;
}
