export const companyBundle = 'company-builder';

export const companyPackages = {
  [companyBundle]: { name: 'Company Builder', description: 'Run all three agents in order to create a launch plan and an editable landing page.' },
  strategist: { name: 'Company Strategist', description: 'Identify a target customer, problem, offer, and differentiator.' },
  'launch-planner': { name: 'Launch Planner', description: 'Create a short plan for validating demand, reaching customers, and measuring progress.' },
  'website-copywriter': { name: 'Website Copywriter', description: 'Draft a text-only landing page you can edit in the visual builder.' },
} as const;

export type CompanyPackage = keyof typeof companyPackages;
export const companyMarketplacePath = '/agents';
export const companyAgentWorkspacePath = '/agents/workspace';
export const companyAgentHostingPath = '/agents/hosting';
export const isLocalCompanyWorkspace = (hostname: string) => ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
export const companyPackageByteLimit = 1024;
const format = 'roolinx-company-agent';
const version = 1;

export function isCompanyPackage(value: unknown): value is CompanyPackage {
  return typeof value === 'string' && Object.hasOwn(companyPackages, value);
}

export function companyPackageDownload(id: CompanyPackage) {
  return `data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify({ format, version, package: id }, null, 2) + '\n')}`;
}

export function parseCompanyPackage(text: string): CompanyPackage {
  const invalid = () => new Error('Choose a supported Company Agents version 1 package from the marketplace.');
  if (new TextEncoder().encode(text).length > companyPackageByteLimit) throw invalid();
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw invalid();
  }
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 3
    || !('format' in value) || value.format !== format || !('version' in value) || value.version !== version
    || !('package' in value) || !isCompanyPackage(value.package)) throw invalid();
  return value.package;
}
