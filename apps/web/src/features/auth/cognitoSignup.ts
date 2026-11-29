const signupErrors: Readonly<Record<string, string>> = {
  CodeMismatchException: 'The verification code was incorrect. Try again.',
  ExpiredCodeException: 'The verification code expired. Request a new one.',
  InvalidPasswordException: 'The password does not meet the account password requirements.',
  InvalidParameterException: 'Check the information you entered and try again.',
  LimitExceededException: 'Too many requests. Wait and try again or request a new verification code.',
  TooManyRequestsException: 'Too many requests. Wait and try again.',
  UsernameExistsException: 'That username is unavailable. Sign in, verify your email, or choose another username.',
  UserLambdaValidationException: 'Cognito could not verify signup eligibility. Start again with a valid birth date.',
  CodeDeliveryFailureException: 'Cognito could not deliver your verification code. Request a new code and try again.',
};

export async function cognitoSignupRequest(
  issuer: string, clientId: string, operation: 'SignUp' | 'ConfirmSignUp' | 'ResendConfirmationCode',
  parameters: Record<string, unknown>,
) {
  const response = await fetch(new URL('/', issuer), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-amz-json-1.1',
      'X-Amz-Target': `AWSCognitoIdentityProviderService.${operation}`,
    },
    body: JSON.stringify({ ...parameters, ClientId: clientId }),
    signal: AbortSignal.timeout(15000),
    credentials: 'omit',
    redirect: 'error',
  });
  const result: unknown = await response.json().catch(() => {
    throw new Error(`Cognito returned an unreadable response (HTTP ${response.status}). Please try again.`);
  });
  const payload = isObject(result) ? result : null;
  if (!response.ok) {
    const type = typeof payload?.__type === 'string' ? payload.__type.split('#').pop() : undefined;
    throw new Error(type && Object.hasOwn(signupErrors, type)
      ? signupErrors[type] : 'Cognito could not complete the request. Please try again.');
  }
  return payload;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
