import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handler } from './pre-sign-up.mjs';

function signup(birthdate, triggerSource = 'PreSignUp_SignUp') {
  return {
    triggerSource,
    request: { userAttributes: birthdate === undefined ? {} : { birthdate } },
    response: { autoConfirmUser: false, autoVerifyEmail: false, autoVerifyPhone: false },
  };
}

test('allows signup on the 13th birthday but not the day before', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-28T00:00:00Z') });
  const eligible = signup('2013-11-28');
  assert.deepEqual(await handler(eligible), signup('2013-11-28'));
  await assert.rejects(handler(signup('2013-11-29')), /not eligible/);
});

test('rejects missing and malformed birth dates on all signup paths', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-28T00:00:00Z') });
  for (const source of ['PreSignUp_SignUp', 'PreSignUp_AdminCreateUser', 'PreSignUp_ExternalProvider']) {
    await assert.rejects(handler(signup(undefined, source)), /valid birth date/);
  }
  for (const invalid of ['2012-02-30', '2013-02-29', '2010-2-01', '2027-01-01', '0000-01-01']) {
    await assert.rejects(handler(signup(invalid)), /valid birth date/);
  }
});

test('uses March 1 for a leap-day birth in a non-leap year', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2025-02-28T23:59:59Z') });
  const leapDay = signup('2012-02-29');
  await assert.rejects(handler(leapDay), /not eligible/);
  t.mock.timers.tick(1000);
  assert.deepEqual(await handler(leapDay), signup('2012-02-29'));
});
