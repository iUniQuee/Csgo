import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import './progression.css';
import { LanguageProvider } from './i18n';
import { installTeamLogos } from './teamLogos';
import { installPackBoosters } from './packBooster';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <LanguageProvider><App /></LanguageProvider>
  </StrictMode>
);

installTeamLogos();
installPackBoosters();

// Installable PWA: register the offline-shell worker in production builds.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {
      /* offline shell is optional */
    });
  });
}
