import type { Session } from '../../shared/types';
import { LaunchWorkspace } from '../builder/LaunchWorkspace';
import { PublishHistory } from '../builder/PublishHistory';
import { SiteDomain } from '../domains/SiteDomain';
import type { Deployment, DeploymentAccess } from './deployment';
import { deploymentCRMPath } from '../../shared/launchRoute';

type LaunchProps = {
  deployment?: Deployment; access: DeploymentAccess | null; session?: Session; error: string;
  onPublishStarted: (id: string) => void;
};

function LaunchContent({ deployment, access, session, error, onPublishStarted }: LaunchProps) {
  if (!session) return <p>Sign in with an authorized account to view launch analytics.</p>;
  if (error) return <p role="alert">{error}</p>;
  if (!access) return <p role="status">Checking deployment access...</p>;
  if (!deployment) return <p role="alert">This deployment is unavailable or your account does not have access to its launch analytics.</p>;
  return <>
    <LaunchWorkspace key={`${session.actorId}:${deployment.id}`} deploymentId={deployment.id}
      session={session} siteUrl={deployment.status === 'ready' ? deployment.url : undefined} hasLeads={deployment.hasLeads} />
    {deployment.status === 'ready' && deployment.url && access.canConnectDomain &&
      <section id="first-publish-domain" className="launch-empty" aria-label="Connect a domain">
        <h3>Connect a domain (optional)</h3>
        <p>Your CloudFront URL works independently. Use the domain setup to verify DNS ownership, routing, and HTTPS.</p>
        <SiteDomain key={`launch-domain:${session.actorId}:${deployment.id}`} session={session} siteId={deployment.id} />
      </section>}
    {deployment.publishVersion !== undefined && <PublishHistory key={`history:${session.actorId}:${deployment.id}`}
      deploymentId={deployment.id} session={session} publishedVersion={deployment.publishVersion}
      status={deployment.status} updateError={deployment.lastUpdateError} canRestore={access.canCreate}
      onStarted={() => onPublishStarted(deployment.id)} />}
  </>;
}

export function DeploymentLaunch(props: LaunchProps) {
  return <section className="launch-report-page">
    <a className="launch-back" href="/"><span aria-hidden="true">&larr;</span> Back to deployments</a>
    <h2>{props.deployment ? `Launch analytics for ${props.deployment.name}` : 'Launch analytics'}</h2>
    {props.deployment && props.access?.canDelete &&
      <a className="deployment-action-link" href={deploymentCRMPath(props.deployment.id)}>Open site CRM</a>}
    <LaunchContent {...props} />
  </section>;
}
