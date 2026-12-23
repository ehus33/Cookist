import { companyAgentHostingPath, companyPackageDownload, companyPackages, isCompanyPackage } from './companyPackages';
import './companyMarketplace.css';

export function CompanyMarketplace() {
  return <main className="company-marketplace">
    <header className="company-marketplace-header">
      <a className="app-action-link" href="/"><span aria-hidden="true">&larr;</span> Back to Roolinx</a>
    </header>
    <div className="company-marketplace-intro">
      <h1>Company Agents marketplace</h1>
      <p>Free packages for your local Roolinx workspace. These files are not apps or model weights, and no AI runs on this page.</p>
      <nav className="workspace-nav" aria-label="Company Agents tools">
        <a href={companyAgentHostingPath}>Open worker hosting</a>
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
          <li>Set up a local Roolinx workspace with the deployment worker, Cognito sign-in, and Ollama running with cloud features disabled.</li>
          <li>Configure and pull the local models for the three Company Agents roles. Check the model’s RAM and disk requirements before pulling it.</li>
          <li>Download a package. In your local workspace, sign in, open a new deployment, and select the page builder. Choose <strong>Import agent package</strong> under <strong>Company agents</strong>.</li>
        </ol>
        <p>Briefs and generation history stay in your local workspace. The agents never publish or provision anything.</p>
      </section>
    </div>
  </main>;
}
