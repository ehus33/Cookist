import { companyAgentHostingPath, companyAgentWorkspacePath, companyPackageDownload, companyPackages, isCompanyPackage,
  isLocalCompanyWorkspace } from './companyPackages';
import './companyMarketplace.css';

export function CompanyMarketplace() {
  return <main className="company-marketplace">
    <header className="company-marketplace-header">
      <a className="app-action-link" href="/"><span aria-hidden="true">&larr;</span> Back to Roolinx</a>
    </header>
    <div className="company-marketplace-intro">
      <h1>Company Agents marketplace</h1>
      <p>Choose a specialist or a three-step workflow. Downloads are optional presets; the local runtime does the work.</p>
      <nav className="workspace-nav" aria-label="Company Agents tools">
        <a href={companyAgentHostingPath}>Open worker hosting</a>
        {isLocalCompanyWorkspace(location.hostname) &&
          <a href={companyAgentWorkspacePath}>Open local agent runtime</a>}
      </nav>
    </div>
    <div className="company-marketplace-content">
      <section aria-labelledby="company-package-catalog">
        <h2 id="company-package-catalog">Available packages</h2>
        {Object.entries(companyPackages).map(([id, info]) => isCompanyPackage(id) &&
          <section className="company-package-row" key={id} aria-labelledby={`agent-${id}`}>
            <div>
              <h3 id={`agent-${id}`}>{info.name}</h3>
              <p>{info.description}</p>
            </div>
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
        <p>Briefs and generation history stay in your local workspace. The agents never publish or provision anything.</p>
        <h3>Python agent starter</h3>
        <p>Download all three files into one folder to try the read-only Draft Inspector. This is a developer template, not an importable preset.</p>
        <ul className="company-starter-files" aria-label="Python agent starter files">
          <li><a href="/agent-template/agent.py" download>agent.py</a> — implementation</li>
          <li><a href="/agent-template/agent.json" download>agent.json</a> — runtime contract</li>
          <li><a href="/agent-template/marketplace.json" download>marketplace.json</a> — listing</li>
        </ul>
      </section>
    </div>
  </main>;
}
