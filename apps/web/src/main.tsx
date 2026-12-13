import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Authentication, PrelaunchSignup } from './features/auth/Authentication';
import { PrelaunchWaitlist } from './features/launch/PrelaunchWaitlist';
import { LaunchGate } from './features/launch/LaunchGate';
import { LegalFooter } from './features/legal/LegalFooter';
import { CompanyMarketplace } from './features/builder/CompanyMarketplace';
import { companyMarketplacePath } from './features/builder/companyPackages';
import './styles.css';

const isMarketplace = window.location.pathname.replace(/\/$/, '') === companyMarketplacePath;
createRoot(document.getElementById('root')!).render(<StrictMode>
  {isMarketplace ? <><CompanyMarketplace /><LegalFooter /></> :
  <LaunchGate beforeLaunch={<PrelaunchWaitlist><PrelaunchSignup showUnavailable /></PrelaunchWaitlist>}>
    <Authentication />
    <LegalFooter />
  </LaunchGate>}
</StrictMode>);
