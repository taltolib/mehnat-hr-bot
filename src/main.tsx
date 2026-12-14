import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { installErrorReporting } from './lib/errorReport';

installErrorReporting();

// After a deploy, a tab opened earlier asks for build files that no longer exist (the PDF
// viewer and other parts loaded on demand). Reload once to get the new version instead
// of showing a broken page; the stamp stops a reload loop.
window.addEventListener('vite:preloadError', (event) => {
  let last = 0;
  try {
    last = Number(sessionStorage.getItem('hr:reloadedAt') || 0);
  } catch {
    /* storage blocked */
  }
  if (Date.now() - last < 60_000) return;
  event.preventDefault();
  try {
    sessionStorage.setItem('hr:reloadedAt', String(Date.now()));
  } catch {
    /* storage blocked */
  }
  window.location.reload();
});

createRoot(document.getElementById('root')!).render(<App />);
