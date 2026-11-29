import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Authentication, PrelaunchSignup } from './features/auth/Authentication';
import { PrelaunchWaitlist } from './features/launch/PrelaunchWaitlist';
import { LaunchGate } from './features/launch/LaunchGate';
import { LegalFooter } from './features/legal/LegalFooter';
import './styles.css';

createRoot(document.getElementById('root')!).render(<StrictMode>
  <LaunchGate beforeLaunch={<PrelaunchWaitlist><PrelaunchSignup showUnavailable /></PrelaunchWaitlist>}>
    <Authentication />
    <LegalFooter />
  </LaunchGate>
</StrictMode>);
