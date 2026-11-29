export async function handler(event) {
  const birthdate = event?.triggerSource === 'PreSignUp_SignUp'
    ? event.request?.validationData?.birthdate
    : event?.request?.userAttributes?.birthdate;
  const today = new Date().toISOString().slice(0, 10);
  if (typeof birthdate !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(birthdate) ||
      birthdate.startsWith('0000-') || birthdate > today) {
    throw new Error('Enter a valid birth date to create an account.');
  }

  const parsed = new Date(`${birthdate}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== birthdate) {
    throw new Error('Enter a valid birth date to create an account.');
  }

  const yearDifference = Number(today.slice(0, 4)) - Number(birthdate.slice(0, 4));
  const birthdayPassed = today.slice(5) >= birthdate.slice(5);
  if (yearDifference - (birthdayPassed ? 0 : 1) < 13) {
    throw new Error('You are not eligible to create an account.');
  }
  return event;
}
