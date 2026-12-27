import { Authentication, PrelaunchSignup } from '../features/auth/Authentication';
import { Landing } from '../features/auth/Landing';
import { CompanyMarketplace } from '../features/builder/CompanyMarketplace';
import { companyMarketplacePath } from '../features/builder/companyPackages';
import { SampleSite } from '../features/builder/SampleSite';
import { demoPath } from '../features/builder/siteStarters';
import { LaunchGate } from '../features/launch/LaunchGate';
import { PrelaunchWaitlist } from '../features/launch/PrelaunchWaitlist';
import { StagingTools } from '../features/launch/StagingTools';
import { LegalFooter, PrivacyPolicy, TermsOfService } from '../features/legal/LegalFooter';

export function AppRoutes() {
  const path = window.location.pathname.replace(/\/$/, '');
  const staging = window.location.hostname === 'staging.trymachi.com';
  const welcome = path === '/welcome' && (staging || import.meta.env.DEV);
  if (path === '/privacy') {
    return <main className="legal-page"><h1>Privacy Policy</h1><div className="legal-document"><PrivacyPolicy /></div></main>;
  }
  if (path === '/terms') {
    return <main className="legal-page"><h1>Terms of Service</h1><div className="legal-document"><TermsOfService /></div></main>;
  }
  const publicPage = welcome ? <Landing error="" workspacePreview onSignIn={() => window.location.assign('/')} /> :
    path === demoPath ? <SampleSite /> :
    path === companyMarketplacePath ? <CompanyMarketplace /> : null;
  return <>
    {staging && <StagingTools />}
    {publicPage ? <>{publicPage}<LegalFooter /></> :
      <LaunchGate beforeLaunch={<PrelaunchWaitlist><PrelaunchSignup showUnavailable /></PrelaunchWaitlist>}>
        <Authentication />
        <LegalFooter />
      </LaunchGate>}
  </>;
}
