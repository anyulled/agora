import './styles/globals.css';
import { StrictMode } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { AgoraApp } from './app';

function mountAgoraClient(): void {
  const container = document.getElementById('agora-root');
  const bootstrap = window.__AGORA_BOOTSTRAP__;
  if (!container || !bootstrap) return;

  const element = (
    <StrictMode>
      <AgoraApp bootstrap={bootstrap} />
    </StrictMode>
  );

  if (container.hasChildNodes()) {
    hydrateRoot(container, element);
  } else {
    createRoot(container).render(element);
  }
}

mountAgoraClient();
