import { companyBundle, isCompanyPackage, type CompanyPackage } from './companyPackages';

export type CompanyResult<Draft> = { draft?: Draft; plan?: string[]; positioning?: string; historyId: string; package: CompanyPackage };

export function parseResult<Draft>(value: unknown, isDraft: (value: unknown) => value is Draft): CompanyResult<Draft> {
  const invalid = () => new Error('The server returned an invalid company agent result.');
  if (!value || typeof value !== 'object' || !('historyId' in value) || typeof value.historyId !== 'string' || !value.historyId) throw invalid();
  const id = 'package' in value ? value.package : companyBundle;
  if (!isCompanyPackage(id)) throw invalid();
  const result: CompanyResult<Draft> = { historyId: value.historyId, package: id };
  if (id === companyBundle || id === 'website-copywriter') {
    if (!('draft' in value) || !isDraft(value.draft)) throw invalid();
    result.draft = value.draft;
  }
  if (id === companyBundle || id === 'launch-planner') {
    if (!('plan' in value) || !Array.isArray(value.plan) || value.plan.length < 3 || value.plan.length > 5
      || !value.plan.every((step): step is string => typeof step === 'string' && !!step.trim())) throw invalid();
    result.plan = value.plan;
  }
  if (id === 'strategist') {
    if (!('positioning' in value) || typeof value.positioning !== 'string' || !value.positioning.trim()) throw invalid();
    result.positioning = value.positioning;
  }
  return result;
}
