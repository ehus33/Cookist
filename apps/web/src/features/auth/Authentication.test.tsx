import { StrictMode } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { authReturnPath, Authentication, PrelaunchSignup } from './Authentication';
import { PrelaunchWaitlist } from '../launch/PrelaunchWaitlist';

const mocks = vi.hoisted(() => {
  const events = {
    addUserLoaded: vi.fn(), addUserUnloaded: vi.fn(), addAccessTokenExpired: vi.fn(), addSilentRenewError: vi.fn(),
    removeUserLoaded: vi.fn(), removeUserUnloaded: vi.fn(), removeAccessTokenExpired: vi.fn(), removeSilentRenewError: vi.fn(),
  };
  return {
    getUser: vi.fn(), signinRedirect: vi.fn(), signinRedirectCallback: vi.fn(),
    revokeTokens: vi.fn(), removeUser: vi.fn(), startSilentRenew: vi.fn(), stopSilentRenew: vi.fn(), events, api: vi.fn(),
  };
});

vi.mock('oidc-client-ts', () => ({
  UserManager: class {
    getUser = mocks.getUser;
    signinRedirect = mocks.signinRedirect;
    signinRedirectCallback = mocks.signinRedirectCallback;
    revokeTokens = mocks.revokeTokens;
    removeUser = mocks.removeUser;
    startSilentRenew = mocks.startSilentRenew;
    stopSilentRenew = mocks.stopSilentRenew;
    events = mocks.events;
  },
  WebStorageStateStore: class {},
}));
vi.mock('../../shared/api', () => ({
  api: mocks.api,
  errorMessage: (error: unknown) => error instanceof Error ? error.message : 'Unexpected error',
}));
vi.mock('../../app/App', () => ({
  App: ({ authenticatedSession, onSignOut, authError }: {
    authenticatedSession?: { actorId: string }; onSignOut?: () => void; authError?: string;
  }) => <div>
    {authenticatedSession ? `Signed in: ${authenticatedSession.actorId}` : 'Workspace'}
    {onSignOut && <button onClick={onSignOut}>Sign out</button>}
    {authError && <p role="alert">{authError}</p>}
  </div>,
}));

beforeEach(() => {
  vi.stubEnv('VITE_AUTH_MODE', 'cognito');
  vi.stubEnv('VITE_COGNITO_ISSUER', 'https://cognito-idp.us-west-2.amazonaws.com/us-west-2_Test');
  vi.stubEnv('VITE_COGNITO_CLIENT_ID', 'client123');
  vi.stubEnv('VITE_COGNITO_DOMAIN', 'https://cookist.auth.us-west-2.amazoncognito.com');
  vi.stubEnv('VITE_COGNITO_SIGNUP_ENABLED', 'false');
  mocks.getUser.mockResolvedValue(null);
  mocks.signinRedirect.mockResolvedValue(undefined);
  mocks.api.mockResolvedValue({ actorId: 'user-1' });
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe('Cognito authentication', () => {
  it('does not show prelaunch registration when signup is disabled', () => {
    render(<PrelaunchSignup />);
    expect(screen.queryByRole('button', { name: 'Create an account' })).not.toBeInTheDocument();
  });

  it('does not offer the waitlist form when the gateway reports it unavailable', async () => {
    mocks.api.mockResolvedValueOnce({ available: false });
    render(<PrelaunchWaitlist><PrelaunchSignup /></PrelaunchWaitlist>);
    expect(screen.queryByRole('button', { name: 'Join the waitlist' })).not.toBeInTheDocument();
    expect(await screen.findByText('The launch waitlist is not available right now.')).toBeVisible();
    expect(mocks.api).toHaveBeenCalledWith(
      `/api/launch-waitlist?origin=${encodeURIComponent(window.location.origin)}`,
      null, { signal: expect.any(AbortSignal) },
    );
    expect(screen.queryByRole('button', { name: 'Join the waitlist' })).not.toBeInTheDocument();
  });

  it('explains how to recover when checking waitlist availability fails', async () => {
    mocks.api.mockRejectedValueOnce(new Error('Gateway offline'));
    render(<PrelaunchWaitlist><PrelaunchSignup /></PrelaunchWaitlist>);
    expect(await screen.findByText(/Could not check waitlist availability/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Join the waitlist' })).not.toBeInTheDocument();
  });

  it('explains unavailable account creation when the countdown shows the optional signup action', () => {
    render(<PrelaunchSignup showUnavailable />);
    expect(screen.getByRole('button', { name: 'Create an account' })).toBeDisabled();
    expect(screen.getByText(/Account creation isn’t enabled/)).toBeVisible();
  });

  it('lets visitors verify a prelaunch account without starting sign-in', async () => {
    vi.stubEnv('VITE_COGNITO_SIGNUP_ENABLED', 'true');
    mocks.api.mockResolvedValueOnce({ available: true })
      .mockRejectedValueOnce(new Error('Could not save your signup.'))
      .mockResolvedValueOnce({ joined: true, confirmationEmailEnabled: true });
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ UserConfirmed: false }))
      .mockResolvedValueOnce(Response.json({}));
    vi.stubGlobal('fetch', fetch);
    render(<PrelaunchWaitlist><PrelaunchSignup /></PrelaunchWaitlist>);
    const waitlist = screen.getByLabelText<HTMLDialogElement>('Join the Roolinx waitlist');
    waitlist.showModal = () => { waitlist.open = true; };
    waitlist.close = () => { waitlist.open = false; };
    expect(screen.queryByRole('button', { name: 'Create an account' })).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Join the waitlist' }));
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'test@example.invalid' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /agree to receive a Roolinx launch email/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Join waitlist' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save your signup.');
    expect(screen.queryByRole('button', { name: 'Create an account' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Join waitlist' }));
    expect(await screen.findByRole('status')).toHaveTextContent('You’re on the waitlist.');
    expect(screen.getByText(/check your inbox for a confirmation/)).toBeVisible();
    expect(mocks.api).toHaveBeenLastCalledWith('/api/launch-waitlist', null, { method: 'POST', body: { email: 'test@example.invalid', consent: true } });
    expect(fetch).not.toHaveBeenCalled();
    const dialog = screen.getByLabelText<HTMLDialogElement>('Roolinx signup');
    dialog.showModal = () => { dialog.open = true; };
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Create an account' }));
    expect(screen.getByRole('dialog', { name: 'Roolinx signup' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Privacy Policy' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Terms of Service' })).toBeVisible();
    fireEvent.change(screen.getByLabelText('Birth date'), { target: { value: '2000-01-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'test-fixture' } });
    fireEvent.change(screen.getByLabelText('Email', { exact: true }), { target: { value: 'test@example.invalid' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Synthetic!123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    fireEvent.change(await screen.findByLabelText('Verification code'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify email' }));
    expect(await screen.findByRole('heading', { name: 'Your account is ready' })).toBeVisible();
    expect(screen.getByText('You can sign in once Roolinx launches.')).toBeVisible();
    expect(screen.queryByRole('button', { name: /sign in/i })).not.toBeInTheDocument();
    expect(mocks.getUser).not.toHaveBeenCalled();
    expect(mocks.signinRedirect).not.toHaveBeenCalled();
  });

  it('gates the app and redirects to sign in or sign up', async () => {
    render(<Authentication />);
    expect(await screen.findByRole('heading', { name: 'Build a site. Deploy to AWS.' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Roolinx catgirl mascot' })).toHaveAttribute('src', '/roolinx-mascot.svg');
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in or sign up' }));
    expect(mocks.signinRedirect).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: 'Create an account' })).not.toBeInTheDocument();
    expect(screen.queryByText('Workspace')).not.toBeInTheDocument();
  });

  it('lets users select a configured provider while preserving agent checkout intent', async () => {
    vi.stubEnv('VITE_COGNITO_AMAZON_ENABLED', 'true');
    vi.stubEnv('VITE_COGNITO_ENTRA_PROVIDER', 'MicrosoftEntra');
    window.history.replaceState(null, '', '/agents/hosting?agent=strategist&checkout=1');
    const { container } = render(<Authentication />);
    await screen.findByRole('button', { name: 'Sign in or sign up' });
    const dialog = container.querySelector<HTMLDialogElement>('.federated-signin')!;
    dialog.showModal = () => { dialog.open = true; };
    dialog.close = () => { dialog.open = false; };
    fireEvent.click(screen.getByRole('button', { name: 'Sign in or sign up' }));
    expect(screen.getByRole('dialog', { name: 'Welcome' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Continue with Amazon' }));
    expect(mocks.signinRedirect).toHaveBeenLastCalledWith({
      state: '/agents/hosting?agent=strategist&checkout=1',
      extraQueryParams: { identity_provider: 'LoginWithAmazon' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue with Microsoft Entra' }));
    expect(mocks.signinRedirect).toHaveBeenLastCalledWith({
      state: '/agents/hosting?agent=strategist&checkout=1',
      extraQueryParams: { identity_provider: 'MicrosoftEntra' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    fireEvent.click(screen.getByRole('button', { name: 'Other sign-in options' }));
    expect(mocks.signinRedirect).toHaveBeenLastCalledWith({ state: '/agents/hosting?agent=strategist&checkout=1' });
  });

  it('rejects invalid federated provider configuration', () => {
    vi.stubEnv('VITE_COGNITO_ENTRA_PROVIDER', 'invalid provider');
    render(<Authentication />);
    expect(screen.getByRole('alert')).toHaveTextContent('Invalid Cognito configuration');
    expect(mocks.signinRedirect).not.toHaveBeenCalled();
  });

  it('carries the private launch page path through sign-in', async () => {
    const path = `/deployments/${'a'.repeat(32)}/launch`;
    window.history.replaceState(null, '', path);
    render(<Authentication />);
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in or sign up' }));
    expect(mocks.signinRedirect).toHaveBeenCalledWith({ state: path });
  });

  it('carries the money account page through sign-in', async () => {
    window.history.replaceState(null, '', '/money');
    render(<Authentication />);
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in or sign up' }));
    expect(mocks.signinRedirect).toHaveBeenCalledWith({ state: '/money' });
  });

  it('retains the selected agent through sign-in', async () => {
    window.history.replaceState(null, '', '/agents/hosting?agent=strategist&agentPurchase=returned');
    render(<Authentication />);
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in or sign up' }));
    expect(mocks.signinRedirect).toHaveBeenCalledWith({ state: '/agents/hosting?agent=strategist' });
  });

  it('retains a requested agent checkout through sign-in', async () => {
    window.history.replaceState(null, '', '/agents/hosting?agent=strategist&checkout=1');
    render(<Authentication />);
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in or sign up' }));
    expect(mocks.signinRedirect).toHaveBeenCalledWith({ state: '/agents/hosting?agent=strategist&checkout=1' });
    expect(authReturnPath('/agents/hosting?agent=strategist&checkout=1')).toBe('/agents/hosting?agent=strategist&checkout=1');
    expect(authReturnPath('/agents/hosting?agent=strategist&checkout=1&next=https://example.com')).toBe('/');
  });

  it('restores only supported app routes from authentication state', () => {
    expect(authReturnPath('/money')).toBe('/money');
    expect(authReturnPath(`/deployments/${'a'.repeat(32)}/launch`)).toBe(`/deployments/${'a'.repeat(32)}/launch`);
    expect(authReturnPath('https://example.com')).toBe('/');
  });

  it('opens the app only after the backend validates the access token', async () => {
    vi.stubEnv('VITE_COGNITO_SIGNUP_ENABLED', 'true');
    mocks.getUser.mockResolvedValue({ expired: false, access_token: 'access-token' });
    render(<Authentication />);
    expect(await screen.findByText('Signed in: user-1')).toBeInTheDocument();
    expect(mocks.api).toHaveBeenCalledWith('/api/me', expect.objectContaining({ token: 'access-token' }));
  });

  it('lets visitors explore the character journey without starting authentication', async () => {
    const scrollTo = vi.fn();
    vi.stubGlobal('scrollTo', scrollTo);
    render(<Authentication />);
    const deploy = await screen.findByRole('button', { name: 'Explore Deploy' });
    expect(screen.getByRole('group', { name: 'Five ways to bring your ideas to life' })).toBeVisible();
    fireEvent.click(deploy);
    expect(scrollTo).toHaveBeenCalledOnce();
    expect(mocks.signinRedirect).not.toHaveBeenCalled();
  });

  it('screens out underage applicants before collecting or sending account details', async () => {
    vi.stubEnv('VITE_COGNITO_SIGNUP_ENABLED', 'true');
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    render(<Authentication />);
    fireEvent.click(await screen.findByRole('button', { name: 'Create an account' }));
    fireEvent.change(screen.getByLabelText('Birth date'), { target: { value: new Date().toISOString().slice(0, 10) } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByRole('alert')).toHaveTextContent('not eligible');
    expect(screen.queryByLabelText('Email', { exact: true })).not.toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('uses the existing age gate when a visitor creates an account from the landing page', async () => {
    vi.stubEnv('VITE_COGNITO_SIGNUP_ENABLED', 'true');
    render(<Authentication />);
    fireEvent.click(await screen.findByRole('button', { name: 'Create an account' }));
    expect(screen.getByLabelText('Birth date')).toBeVisible();
    expect(mocks.signinRedirect).not.toHaveBeenCalled();
  });

  it('uses temporary Cognito validation data, verifies the code and returns to the existing sign-in flow', async () => {
    vi.stubEnv('VITE_COGNITO_SIGNUP_ENABLED', 'true');
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ UserConfirmed: false }))
      .mockResolvedValueOnce(Response.json({ __type: 'CodeMismatchException' }, { status: 400 }))
      .mockResolvedValueOnce(Response.json({}))
      .mockResolvedValueOnce(Response.json({}));
    vi.stubGlobal('fetch', fetch);
    render(<Authentication />);
    fireEvent.click(await screen.findByRole('button', { name: 'Create an account' }));
    fireEvent.change(screen.getByLabelText('Birth date'), { target: { value: '2000-01-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'test-fixture' } });
    fireEvent.change(screen.getByLabelText('Email', { exact: true }), { target: { value: 'test@example.invalid' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Synthetic!123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    await screen.findByRole('heading', { name: 'Verify your email' });
    const [url, signup] = fetch.mock.calls[0];
    expect(url.href).toBe('https://cognito-idp.us-west-2.amazonaws.com/');
    expect(signup.headers['X-Amz-Target']).toBe('AWSCognitoIdentityProviderService.SignUp');
    expect(JSON.parse(signup.body)).toEqual({
      ClientId: 'client123', Username: 'test-fixture', Password: 'Synthetic!123',
      UserAttributes: [{ Name: 'email', Value: 'test@example.invalid' }],
      ValidationData: [{ Name: 'birthdate', Value: '2000-01-01' }],
    });

    fireEvent.change(screen.getByLabelText('Verification code'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify email' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('incorrect');
    fireEvent.click(screen.getByRole('button', { name: 'Resend code' }));
    expect(await screen.findByRole('status')).toHaveTextContent('new verification code');
    expect(fetch.mock.calls[2][1].headers['X-Amz-Target']).toBe('AWSCognitoIdentityProviderService.ResendConfirmationCode');
    expect(JSON.parse(fetch.mock.calls[2][1].body)).toEqual({ ClientId: 'client123', Username: 'test-fixture' });
    fireEvent.change(screen.getByLabelText('Verification code'), { target: { value: '987654' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify email' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Continue to sign in' }));
    expect(fetch.mock.calls[3][1].headers['X-Amz-Target']).toBe('AWSCognitoIdentityProviderService.ConfirmSignUp');
    expect(JSON.parse(fetch.mock.calls[3][1].body)).toEqual({
      ClientId: 'client123', Username: 'test-fixture', ConfirmationCode: '987654',
    });
    expect(mocks.signinRedirect).toHaveBeenCalledOnce();
  });

  it('keeps the app closed if the backend rejects the token', async () => {
    mocks.getUser.mockResolvedValue({ expired: false, access_token: 'invalid' });
    mocks.api.mockRejectedValue(new Error('Invalid access token'));
    render(<Authentication />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid access token');
    expect(screen.queryByText(/Signed in:/)).not.toBeInTheDocument();
  });

  it('surfaces sign-out failures instead of claiming success', async () => {
    mocks.getUser.mockResolvedValue({ expired: false, access_token: 'access-token' });
    mocks.revokeTokens.mockRejectedValue(new Error('network unavailable'));
    render(<Authentication />);
    fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Could not sign out'));
    expect(mocks.removeUser).not.toHaveBeenCalled();
  });

  it('does not silently fall back to demo when configuration is incomplete', () => {
    vi.stubEnv('VITE_COGNITO_CLIENT_ID', '');
    render(<Authentication />);
    expect(screen.getByRole('alert')).toHaveTextContent('Invalid Cognito configuration');
    expect(screen.queryByText('Workspace')).not.toBeInTheDocument();
  });

  it('handles the OAuth callback once under React strict mode and restores the private launch page', async () => {
    const path = `/deployments/${'a'.repeat(32)}/launch`;
    window.history.replaceState(null, '', '/auth/callback?code=example&state=example');
    mocks.signinRedirectCallback.mockResolvedValue({ expired: false, access_token: 'access-token', state: path });
    render(<StrictMode><Authentication /></StrictMode>);
    expect(await screen.findByText('Signed in: user-1')).toBeInTheDocument();
    expect(mocks.signinRedirectCallback).toHaveBeenCalledOnce();
    expect(window.location.pathname).toBe(path);
  });
});
