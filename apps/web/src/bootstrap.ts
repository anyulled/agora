import type {
  Presentation,
  PresentationSession,
  RevealTheme,
  RevealTransition,
} from '@agora/contracts';

export type AgoraThemePreference = 'system' | 'light' | 'dark';

export interface LandingBootstrap {
  page: 'landing';
  adminLoginHref: string;
}

export interface AdminBootstrap {
  page: 'admin';
  localDevToken: string;
  accessEmail: string;
  accessLogoutUrl: string;
  publicOrigin: string;
}

export interface DeckEditorBootstrap {
  page: 'editor';
  presentation: Presentation;
  themes: readonly RevealTheme[];
  transitions: readonly RevealTransition[];
  localDevToken: string;
  accessEmail: string;
  publicOrigin: string;
}

export interface AudienceBootstrap {
  page: 'audience';
  sessionId: string;
}

export interface AudienceNotFoundBootstrap {
  page: 'audience-not-found';
}

export interface ProjectorStageBootstrap {
  page: 'projector-stage';
  session: PresentationSession;
  presentation: Presentation;
  token: string;
  hasDeck: boolean;
}

export interface ProjectorDeckBootstrap {
  page: 'projector-deck';
  session: PresentationSession;
  presentation: Presentation;
}

export interface ProjectorFallbackBootstrap {
  page: 'projector-fallback';
  sessionId: string;
}

export type AgoraPageBootstrap =
  | LandingBootstrap
  | AdminBootstrap
  | DeckEditorBootstrap
  | AudienceBootstrap
  | AudienceNotFoundBootstrap
  | ProjectorStageBootstrap
  | ProjectorDeckBootstrap
  | ProjectorFallbackBootstrap;

declare global {
  interface Window {
    __AGORA_BOOTSTRAP__?: AgoraPageBootstrap;
  }
}

export function serializeInlineJson(data: unknown): string {
  return JSON.stringify(data)
    .replaceAll('<', String.raw`\u003c`)
    .replaceAll('>', String.raw`\u003e`)
    .replaceAll('&', String.raw`\u0026`);
}

export function buildBootstrapInlineScript(bootstrap: AgoraPageBootstrap): string {
  return `(function(){window.__AGORA_BOOTSTRAP__=${serializeInlineJson(bootstrap)};try{var t=localStorage.getItem('agora-theme')||'system';var d=t==='dark'||(t==='system'&&typeof matchMedia==='function'&&matchMedia('(prefers-color-scheme: dark)').matches);if(typeof document!=='undefined'&&document.documentElement){document.documentElement.classList.toggle('dark',d);document.documentElement.dataset.theme=t;}}catch(e){}})();`;
}
