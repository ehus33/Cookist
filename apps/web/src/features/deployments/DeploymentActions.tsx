import type { Session } from '../../shared/types';
import { deploymentCRMPath, deploymentLaunchPath } from '../../shared/launchRoute';
import { SiteBilling } from '../billing/SiteBilling';
import { SiteDomain } from '../domains/SiteDomain';
import type { Deployment, DeploymentAccess } from './deployment';

const lifecycleNotes: Partial<Record<Deployment['status'], string>> = {
  failed: 'Deployment failed. An operator must inspect the private Terraform log and state.',
  running: 'If the server was interrupted, an operator must check the worker and state before trying again.',
  deleting: 'Deleting AWS resources. State is retained until cleanup succeeds.',
  cleanup_failed: 'Cleanup failed. State is retained; inspect the private Terraform log, fix the cause, then retry cleanup.',
};

function DeploymentLinks({ deployment, access }: { deployment: Deployment; access?: DeploymentAccess | null }) {
  if (!access) return null;
  if (!access.canDelete && (!deployment.url || access.paymentRequired)) return null;
  const launchPath = deploymentLaunchPath(deployment.id);
  return <div className="deployment-links">
    {access.canDelete && <a className="deployment-action-link" href={launchPath} aria-label={`Launch analytics for ${deployment.name}`}>Launch analytics</a>}
    {access.canDelete && <a className="deployment-action-link" href={deploymentCRMPath(deployment.id)} aria-label={`Customer CRM for ${deployment.name}`}>Customer CRM</a>}
    {access.canDelete && deployment.publishVersion !== undefined &&
      <a className="deployment-action-link" href={`${launchPath}#publish-history`} aria-label={`Publish history for ${deployment.name}`}>Publish history</a>}
    {access.canDelete && deployment.status === 'ready' && deployment.url &&
      <a className="deployment-action-link" href={`${launchPath}#first-publish`} aria-label={`First publish guide for ${deployment.name}`}>First publish guide</a>}
    {deployment.url && !access.paymentRequired &&
      <a className="deployment-action-link deployment-action-link-external" href={deployment.url} target="_blank" rel="noreferrer">Open site</a>}
  </div>;
}

export function DeploymentActions({ deployment, access, session, busy, deleting, onEdit, onData, onDelete }: {
  deployment: Deployment; access?: DeploymentAccess | null; session?: Session; busy: boolean; deleting: boolean;
  onEdit: (deployment: Deployment) => void; onData: (deployment: Deployment) => void; onDelete: (deployment: Deployment) => void;
}) {
  const note = lifecycleNotes[deployment.status];
  const canDelete = access?.canDelete && ['ready', 'failed', 'cleanup_failed'].includes(deployment.status);
  return <>
    {deployment.style && <small className="site-style-label">Style: {deployment.style}</small>}
    {deployment.lastUpdateError && <small role="alert">{deployment.lastUpdateError}</small>}
    {deployment.canEdit && access?.canCreate && <button type="button" disabled={busy} onClick={() => onEdit(deployment)}>Edit {deployment.name}</button>}
    {deployment.canData && access?.canDelete && <button type="button" onClick={() => onData(deployment)}>Data for {deployment.name}</button>}
    {access?.billingModel === 'site-features' && access.role === 'customer_admin' && session &&
      <SiteBilling key={`${session.actorId}-${deployment.id}`} session={session} siteId={deployment.id} portalOnly />}
    <DeploymentLinks deployment={deployment} access={access} />
    {deployment.status === 'ready' && deployment.url && access?.canConnectDomain && session &&
      <SiteDomain key={`${session.actorId}:${deployment.id}`} session={session} siteId={deployment.id} />}
    {note && <small>{note}</small>}
    {canDelete && <button type="button" disabled={deleting} onClick={() => onDelete(deployment)}
      aria-label={`${deployment.status === 'cleanup_failed' ? 'Retry cleanup for' : 'Delete'} ${deployment.name}`}>
      {deployment.status === 'cleanup_failed' ? 'Retry cleanup' : 'Delete resources'}
    </button>}
  </>;
}
