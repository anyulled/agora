import { renderToString } from 'react-dom/server';
import { AgoraApp } from './app';
import { type AgoraPageBootstrap, buildBootstrapInlineScript } from './bootstrap';

export interface RenderDocumentOptions {
  devClientEntry?: string;
}

export function escapeHtml(str: string): string {
  return str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function resolveDocumentTitle(bootstrap: AgoraPageBootstrap): string {
  switch (bootstrap.page) {
    case 'landing':
      return 'Agora — Interactive Presentations';
    case 'admin':
      return 'Agora Admin — Presentation Management';
    case 'editor':
      return `2D Reveal.js Studio — ${bootstrap.presentation.title || 'Untitled'}`;
    case 'audience':
      return 'Agora Audience Companion';
    case 'audience-not-found':
      return 'Session not found | Agora';
    case 'projector-stage':
    case 'projector-deck':
      return `${bootstrap.presentation.title} — Agora Projector View`;
    case 'projector-fallback':
      return 'Agora Projector View';
  }
}

export function renderAgoraPageHtml(
  bootstrap: AgoraPageBootstrap,
  options?: RenderDocumentOptions,
): string {
  const appMarkup = renderToString(<AgoraApp bootstrap={bootstrap} />);
  const title = escapeHtml(resolveDocumentTitle(bootstrap));
  const inlineBootstrap = buildBootstrapInlineScript(bootstrap);
  const clientEntry = options?.devClientEntry ?? '/assets/ui/entry-client.js';
  const cssLink = options?.devClientEntry
    ? ''
    : '<link rel="stylesheet" href="/assets/ui/agora-ui.css" />';
  const fontLinks =
    '<link rel="preconnect" href="https://fonts.googleapis.com" /><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin /><link href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@500;700&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet" />';
  const extraMeta =
    bootstrap.page === 'landing'
      ? `<meta name="description" content="Run interactive Reveal.js presentations with live Q&amp;A, polls, word clouds, and an audience companion." />${fontLinks}`
      : bootstrap.page === 'projector-stage'
        ? `<meta name="referrer" content="no-referrer" />${fontLinks}`
        : fontLinks;

  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8" />',
    '<meta name="viewport" content="width=device-width, initial-scale=1.0" />',
    `<title>${title}</title>`,
    extraMeta,
    cssLink,
    `<script>${inlineBootstrap}</script>`,
    '</head>',
    '<body>',
    `<div id="agora-root">${appMarkup}</div>`,
    `<script type="module" src="${escapeHtml(clientEntry)}"></script>`,
    '</body>',
    '</html>',
  ].join('');
}
