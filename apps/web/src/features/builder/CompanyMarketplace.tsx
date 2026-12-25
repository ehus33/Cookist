import { useState } from 'react';
import { zipSync } from 'fflate';
import { companyAgentHostingPath, companyAgentWorkspacePath, companyPackageDownload, companyPackages, downloadBlob, isCompanyPackage,
  isLocalCompanyWorkspace } from './companyPackages';
import { formatAgentPrice, useCompanyAgentCatalog } from './useCompanyAgentCatalog';
import './companyMarketplace.css';

const starterFiles = ['agent.py', 'agent.json', 'marketplace.json'] as const;

export async function buildStarterPackage(): Promise<Uint8Array> {
  const entries = await Promise.all(starterFiles.map(async file => {
    const response = await fetch(`/agent-template/${file}`);
    if (!response.ok || response.headers.get('content-type')?.toLowerCase().startsWith('text/html')) {
      throw new Error(`Unable to download ${file}. Try again.`);
    }
    return [file, new Uint8Array(await response.arrayBuffer())] as const;
  }));
  return zipSync(Object.fromEntries(entries));
}

export function CompanyMarketplace() {
  const [packaging, setPackaging] = useState(false);
  const [packageError, setPackageError] = useState('');
  const { prices, error: catalogError } = useCompanyAgentCatalog();

  async function downloadStarter() {
    setPackaging(true);
    setPackageError('');
    try {
      const archive = await buildStarterPackage();
      downloadBlob(new Blob([new Uint8Array(archive)], { type: 'application/zip' }), 'draft-inspector.zip');
    } catch (error) {
      setPackageError(error instanceof Error ? error.message : 'Unable to build the starter package. Try again.');
    } finally {
      setPackaging(false);
    }
  }

  return <main className="company-marketplace">
    <header className="company-marketplace-header">
      <a className="app-action-link" href="/"><span aria-hidden="true">&larr;</span> Back to Roolinx</a>
    </header>
    <div className="company-marketplace-intro">
      <h1>Company Agents marketplace</h1>
      <p>Choose an agent to publish to your site. Publication is a one-time purchase per account; AWS compute costs are separate.</p>
      <nav className="workspace-nav" aria-label="Company Agents tools">
        <a href={companyAgentHostingPath}>Open worker hosting</a>
        {isLocalCompanyWorkspace(location.hostname) &&
          <a href={companyAgentWorkspacePath}>Open local agent runtime</a>}
      </nav>
    </div>
    <div className="company-marketplace-content">
      <section aria-labelledby="company-package-catalog">
        <h2 id="company-package-catalog">Available packages</h2>
        {catalogError && <p role="alert">Publication prices unavailable: {catalogError}</p>}
        {Object.entries(companyPackages).map(([id, info]) => isCompanyPackage(id) &&
          <section className="company-package-row" key={id} aria-labelledby={`agent-${id}`}>
            <div>
              <h3 id={`agent-${id}`}>{info.name}</h3>
              <p>{info.description}</p>
              {prices?.[id] !== undefined && <p>{formatAgentPrice(prices[id])} one-time · compute costs separate</p>}
            </div>
            {prices?.[id] !== undefined && <a className="app-action-link" href={`${companyAgentHostingPath}?agent=${encodeURIComponent(id)}&checkout=1`}>
              Publish {info.name}
            </a>}
            <a className="app-action-link" download={`roolinx-${id}.json`} href={companyPackageDownload(id)}>
              Download {info.name} <span aria-hidden="true">&darr;</span>
            </a>
          </section>)}
      </section>
      <section className="company-package-guide" aria-labelledby="company-package-setup">
        <h2 id="company-package-setup">How to use a package</h2>
        <ol>
          <li>Set up a local Roolinx gateway with Cognito sign-in and Ollama running with cloud features disabled.</li>
          <li>Configure and pull the local models for the three Company Agents roles. Check the model’s RAM and disk requirements before pulling it.</li>
          <li>Open the local agent runtime, sign in, choose a role or workflow, and enter a company brief. You can import a preset instead of choosing from the list.</li>
        </ol>
        <p>Local runtime briefs and generation history stay in your local workspace. Local runs do not publish anything.</p>
        <h3>Python agent starter</h3>
        <p>Download all three files into one folder to try the read-only Draft Inspector. This is a developer template, not an importable preset.</p>
        <button type="button" disabled={packaging} onClick={() => void downloadStarter()}>
          {packaging ? 'Preparing package...' : 'Download starter package (.zip)'}
        </button>
        {packageError && <p role="alert">{packageError}</p>}
        <ul className="company-starter-files" aria-label="Python agent starter files">
          <li><a href="/agent-template/agent.py" download>agent.py</a> — implementation</li>
          <li><a href="/agent-template/agent.json" download>agent.json</a> — runtime contract</li>
          <li><a href="/agent-template/marketplace.json" download>marketplace.json</a> — listing</li>
        </ul>
      </section>
    </div>
  </main>;
}
