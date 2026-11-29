import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { cognitoSignupRequest } from './cognitoSignup';

type Step = { name: 'age' } | { name: 'account'; birthdate: string }
  | { name: 'confirm'; username: string } | { name: 'complete' };

function birthdateError(birthdate: string): string {
  const today = new Date().toISOString().slice(0, 10);
  const date = new Date(`${birthdate}T00:00:00Z`);
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(birthdate) || birthdate.startsWith('0000-')
    || birthdate > today || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== birthdate) {
    return 'Enter a valid birth date.';
  }
  const years = Number(today.slice(0, 4)) - Number(birthdate.slice(0, 4));
  return years - Number(today.slice(5) < birthdate.slice(5)) < 13 ? 'You are not eligible to create an account.' : '';
}

export function Signup({ issuer, clientId, onSignIn, onBack }: {
  issuer: string; clientId: string;
} & ({ onSignIn: () => void; onBack: () => void } | { onSignIn?: never; onBack?: never })) {
  const [step, setStep] = useState<Step>({ name: 'age' });
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const Container = onSignIn ? 'main' : 'section';
  const Heading = onSignIn ? 'h1' : 'h2';
  const isStandalone = Boolean(onSignIn);
  useEffect(() => {
    if (isStandalone || step.name !== 'age') heading.current?.focus();
  }, [isStandalone, step.name]);

  function go(next: Step) {
    setError('');
    setNotice('');
    setStep(next);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    setError('');
    setNotice('');
    if (step.name === 'age') {
      const birthdate = String(data.get('birthdate') ?? '');
      const invalid = birthdateError(birthdate);
      if (invalid) {
        event.currentTarget.reset();
        setError(invalid);
      } else {
        go({ name: 'account', birthdate });
      }
      return;
    }

    setBusy(true);
    try {
      if (step.name === 'account') {
        const username = String(data.get('username') ?? '');
        const result = await cognitoSignupRequest(issuer, clientId, 'SignUp', {
          Username: username,
          Password: String(data.get('password') ?? ''),
          UserAttributes: [{ Name: 'email', Value: String(data.get('email') ?? '') }],
          ValidationData: [{ Name: 'birthdate', Value: step.birthdate }],
        });
        if (typeof result?.UserConfirmed !== 'boolean') throw new Error('Cognito returned an invalid signup response.');
        go(result.UserConfirmed ? { name: 'complete' } : { name: 'confirm', username });
      } else if (step.name === 'confirm') {
        const username = step.username || String(data.get('username') ?? '');
        if (!username.trim()) throw new Error('Enter the username you registered with.');
        if (event.nativeEvent instanceof SubmitEvent && event.nativeEvent.submitter?.getAttribute('value') === 'resend') {
          await cognitoSignupRequest(issuer, clientId, 'ResendConfirmationCode', { Username: username });
          setNotice('A new verification code was requested. Check your email.');
        } else {
          await cognitoSignupRequest(issuer, clientId, 'ConfirmSignUp', {
            Username: username, ConfirmationCode: String(data.get('code') ?? '').trim(),
          });
          go({ name: 'complete' });
        }
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Account setup failed. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return <Container className="auth-page auth-signup">
    <Heading ref={heading} tabIndex={-1}>{step.name === 'confirm' ? 'Verify your email'
      : step.name === 'complete' ? 'Your account is ready' : 'Create a Roolinx account'}</Heading>
    {!onSignIn && step.name === 'age' && <p>Create your account now. Sign-in opens at launch.</p>}
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {step.name === 'complete' ? (onSignIn
      ? <button className="auth-cta" type="button" onClick={onSignIn}>Continue to sign in</button>
      : <p>You can sign in once Roolinx launches.</p>) :
      <form className="signup-form" key={step.name} onSubmit={submit}>
        <fieldset disabled={busy}>
          {step.name === 'age' && <>
            <label>Birth date <input name="birthdate" type="date" required aria-describedby="signup-age-note" /></label>
            <p id="signup-age-note">We use your birth date to check eligibility. It is not saved on your account.</p>
            <button className="auth-cta" type="submit">Continue</button>
            <button className="auth-cta" type="button" onClick={() => go({ name: 'confirm', username: '' })}>I already have a verification code</button>
          </>}
          {step.name === 'account' && <>
            <label>Username <input name="username" autoComplete="username" required maxLength={128} /></label>
            <label>Email <input name="email" type="email" autoComplete="email" required /></label>
            <label>Password <input name="password" type="password" autoComplete="new-password" required maxLength={256} /></label>
            <button className="auth-cta" type="submit">{busy ? 'Creating account...' : 'Create account'}</button>
          </>}
          {step.name === 'confirm' && <>
            {!step.username && <label>Username <input name="username" autoComplete="username" required maxLength={128} /></label>}
            <label>Verification code <input name="code" autoComplete="one-time-code" inputMode="numeric" required /></label>
            <button className="auth-cta" type="submit">Verify email</button>
            <button type="submit" value="resend" formNoValidate>Resend code</button>
          </>}
        </fieldset>
      </form>}
    {onBack && step.name !== 'complete' && <button type="button" disabled={busy} onClick={onBack}>Back to sign in</button>}
  </Container>;
}
