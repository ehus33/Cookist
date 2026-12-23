import type { SiteStyle } from '../builder/siteStarters';
import { isSiteStyle } from '../builder/siteStarters';
import type { AlertDeployment } from './DeploymentAlerts';

export type Deployment = AlertDeployment & { region: string; style?: SiteStyle; canEdit?: boolean; canData?: boolean; hasLeads?: boolean };
export type DeploymentAccess = {
  role: string; subscribed: boolean; paymentRequired: boolean; canList: boolean; canCreate: boolean; canDelete: boolean;
  canCheckout?: boolean; canManageBilling?: boolean; canConnectDomain?: boolean; canEmailFeedback?: boolean;
  canUseCompanyAgents?: boolean; canCheckAws?: boolean; billingModel?: 'site-features'; dynamicEnabled?: boolean; canUseDynamic?: boolean;
};

export function isDeploymentAccess(value: unknown): value is DeploymentAccess {
  if (!value || typeof value !== 'object') return false;
  const access = value as Record<string, unknown>;
  const requiredFlags = ['subscribed', 'canList', 'canCreate', 'canDelete', 'paymentRequired'];
  const optionalFlags = ['canCheckout', 'canManageBilling', 'canConnectDomain', 'canEmailFeedback',
    'canUseCompanyAgents', 'canCheckAws', 'dynamicEnabled', 'canUseDynamic'];
  return typeof access.role === 'string'
    && ['platform_owner', 'customer_admin', 'deployer', 'viewer', 'none'].includes(access.role)
    && requiredFlags.every(key => typeof access[key] === 'boolean')
    && optionalFlags.every(key => access[key] === undefined || typeof access[key] === 'boolean')
    && (access.billingModel === undefined || access.billingModel === 'site-features');
}

export function isDeployment(value: unknown): value is Deployment {
  if (!value || typeof value !== 'object') return false;
  const deployment = value as Record<string, unknown>;
  return ['id', 'name', 'region'].every(key => typeof deployment[key] === 'string')
    && typeof deployment.status === 'string'
    && ['running', 'ready', 'failed', 'deleting', 'cleanup_failed'].includes(deployment.status)
    && (deployment.style === undefined || isSiteStyle(deployment.style))
    && ['canEdit', 'canData', 'hasLeads'].every(key => deployment[key] === undefined || typeof deployment[key] === 'boolean')
    && (deployment.publishVersion === undefined || (typeof deployment.publishVersion === 'number'
      && Number.isSafeInteger(deployment.publishVersion) && deployment.publishVersion > 0))
    && (deployment.lastUpdateError === undefined || typeof deployment.lastUpdateError === 'string')
    && (deployment.url === undefined || (typeof deployment.url === 'string' && /^https:\/\/[a-z0-9-]+\.cloudfront\.net$/.test(deployment.url)));
}
