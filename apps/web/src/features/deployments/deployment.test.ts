import { describe, expect, it } from 'vitest';
import { isDeployment, isDeploymentAccess } from './deployment';

const access = { role: 'viewer', subscribed: false, paymentRequired: true, canList: true, canCreate: false, canDelete: false };
const deployment = { id: 'one', name: 'Example', region: 'us-west-2', status: 'ready' };

describe('deployment response validation', () => {
  it('accepts explicit false permissions and optional fields omitted by older responses', () => {
    expect(isDeploymentAccess(access)).toBe(true);
    expect(isDeployment(deployment)).toBe(true);
    expect(isDeploymentAccess({ ...access, canUseDynamic: false, billingModel: 'site-features' })).toBe(true);
    expect(isDeployment({ ...deployment, canEdit: false, publishVersion: 1, url: 'https://example.cloudfront.net' })).toBe(true);
  });

  it.each([
    { ...access, canCreate: undefined },
    { ...access, canDelete: 'false' },
    { ...access, canUseDynamic: null },
    { ...access, role: 'administrator' },
    { ...access, billingModel: 'unknown' },
  ])('rejects malformed or unknown deployment permissions: %j', value => {
    expect(isDeploymentAccess(value)).toBe(false);
  });

  it.each([
    { ...deployment, canEdit: 'false' },
    { ...deployment, status: 'unknown' },
    { ...deployment, publishVersion: 1.5 },
    { ...deployment, publishVersion: 0 },
    { ...deployment, url: 'https://example.cloudfront.net/extra' },
    { ...deployment, url: 'https://example.com' },
  ])('rejects malformed deployment data: %j', value => {
    expect(isDeployment(value)).toBe(false);
  });
});
