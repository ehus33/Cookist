import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Authentication } from './features/auth/Authentication';
import { LegalFooter } from './features/legal/LegalFooter';
import './styles.css';

createRoot(document.getElementById('root')!).render(<StrictMode>
  <Authentication />
  <LegalFooter />
</StrictMode>);
