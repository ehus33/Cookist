import type { Session } from '../../shared/types';
import { CompanyAgents } from './CompanyAgents';
import { companyAgentHostingPath } from './companyPackages';
import { isPageBlock, type PageBlock } from './pageBlocks';

export type CompanyPreview = { name: string; blocks: PageBlock[] };

export function isCompanyPreview(value: unknown): value is CompanyPreview {
  return !!value && typeof value === 'object' && 'name' in value && typeof value.name === 'string'
    && 'blocks' in value && Array.isArray(value.blocks) && value.blocks.length >= 2 && value.blocks.length <= 6
    && value.blocks.every(block => isPageBlock(block) && (block.type === 'heading' || block.type === 'text'));
}

export function previewDraft(draft: CompanyPreview) {
  return <section className="company-agent-result company-agent-draft" aria-label="Landing page draft">
    <h4>Landing page draft: {draft.name}</h4>
    {draft.blocks.map(block => block.type === 'heading'
      ? <h5 key={block.id}>{block.text}</h5>
      : <p key={block.id}>{block.text}</p>)}
  </section>;
}

export function CompanyAgentWorkspace({ session }: { session: Session }) {
  return <section className="company-agent-workspace" aria-labelledby="company-runtime-title">
    <h2 id="company-runtime-title">Company Agent Runtime</h2>
    <p>Run a role or the three-role workflow using your configured local runtime. Depending on the server
      configuration, this uses local Ollama or a disposable offline container.</p>
    <p><a className="app-action-link" href={companyAgentHostingPath}>Open worker hosting</a></p>
    <CompanyAgents session={session} isDraft={isCompanyPreview} runtimePreview={previewDraft} />
  </section>;
}
