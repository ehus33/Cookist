import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Authentication, PrelaunchSignup } from './features/auth/Authentication';
import { PrelaunchWaitlist } from './features/launch/PrelaunchWaitlist';
import { LaunchGate } from './features/launch/LaunchGate';
import { LegalFooter } from './features/legal/LegalFooter';
import { CompanyMarketplace } from './features/builder/CompanyMarketplace';
import { companyMarketplacePath } from './features/builder/companyPackages';
import { SampleSite } from './features/builder/SampleSite';
import { demoPath } from './features/builder/siteStarters';
import './styles.css';

const path = window.location.pathname.replace(/\/$/, '');
createRoot(document.getElementById('root')!).render(<StrictMode>
  {path === demoPath ? <><SampleSite /><LegalFooter /></> :
  path === companyMarketplacePath ? <><CompanyMarketplace /><LegalFooter /></> :
  <LaunchGate beforeLaunch={<PrelaunchWaitlist><PrelaunchSignup showUnavailable /></PrelaunchWaitlist>}>
    <Authentication />
    <LegalFooter />
  </LaunchGate>}
</StrictMode>);
