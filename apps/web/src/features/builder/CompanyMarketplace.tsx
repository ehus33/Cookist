import { companyPackageDownload, companyPackages, isCompanyPackage } from './companyPackages';

export function CompanyMarketplace() {
  return <main className="workspace">
    <p><a href="/">Back to Roolinx</a></p>
    <h1>Company Agents marketplace</h1>
    <p>Download free, curated packages for your local Roolinx workspace. These files are not apps or model weights, and no AI runs on this page.</p>
    <h2>How to use a package</h2>
    <ol>
      <li>Set up a local Roolinx workspace with the deployment worker, Cognito sign-in, and Ollama running with cloud features disabled.</li>
      <li>Configure and pull the local models for the three Company Agents roles. Check the model’s RAM and disk requirements before pulling it.</li>
      <li>Download a package below. In the local workspace, sign in, open a new deployment, and select the page builder. Choose <strong>Import agent package</strong> under <strong>Company agents</strong>.</li>
    </ol>
    <p>Briefs and generation history stay in your local workspace. The agents never publish or provision anything.</p>
    {Object.entries(companyPackages).map(([id, info]) => isCompanyPackage(id) &&
      <section key={id} aria-labelledby={`agent-${id}`}>
        <h2 id={`agent-${id}`}>{info.name}</h2>
        <p>{info.description}</p>
        <a download={`roolinx-${id}.json`} href={companyPackageDownload(id)}>Download {info.name}</a>
      </section>)}
  </main>;
}
