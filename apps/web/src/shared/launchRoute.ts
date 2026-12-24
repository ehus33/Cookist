export function launchDeploymentId(path: unknown): string | undefined {
  return typeof path === 'string' ? /^\/deployments\/([a-f0-9]{32})\/launch\/?$/.exec(path)?.[1] : undefined;
}

export function deploymentLaunchPath(id: string): string {
  return `/deployments/${encodeURIComponent(id)}/launch`;
}

export function deploymentCRMId(path: unknown): string | undefined {
  return typeof path === 'string' ? /^\/deployments\/([a-f0-9]{32})\/crm\/?$/.exec(path)?.[1] : undefined;
}

export function deploymentCRMPath(id: string): string {
  return `/deployments/${encodeURIComponent(id)}/crm`;
}
