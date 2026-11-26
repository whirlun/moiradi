import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { readBootstrapData } from './bootstrap.js';

const rootEl = document.getElementById('moiradi-root');
if (rootEl) {
  const bootstrap = readBootstrapData();
  createRoot(rootEl).render(
    <StrictMode>
      <App bootstrap={bootstrap} />
    </StrictMode>,
  );
}
