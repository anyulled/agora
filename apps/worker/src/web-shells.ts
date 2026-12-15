import type { Presentation, PresentationSession } from '@agora/contracts';
import {
  escapeHtml,
  renderAgoraPageHtml,
  serializeAgoraRevealRuntimeJs,
  serializeInlineJson,
  stripTrailingSlashes,
} from '@agora/web';

export { escapeHtml, serializeInlineJson };

export interface AdminPageShellOptions {
  localDevToken?: string;
  accessEmail?: string;
  accessLogoutUrl?: string;
  publicOrigin?: string;
  devClientEntry?: string;
}

export function renderAgoraDocument(
  bootstrap: Parameters<typeof renderAgoraPageHtml>[0],
  devClientEntry?: string,
): string {
  const devRender = devClientEntry
    ? (globalThis as { __AGORA_DEV_RENDER_HTML__?: typeof renderAgoraPageHtml })
        .__AGORA_DEV_RENDER_HTML__
    : undefined;
  const renderer = devRender ?? renderAgoraPageHtml;
  return renderer(bootstrap, devClientEntry ? { devClientEntry } : undefined);
}

export function renderLandingPageShell(adminLoginHref: string, devClientEntry?: string): string {
  return renderAgoraDocument({ page: 'landing', adminLoginHref }, devClientEntry);
}

export function renderAdminPageShell(options?: AdminPageShellOptions): string {
  return renderAgoraDocument(
    {
      page: 'admin',
      localDevToken: options?.localDevToken ?? '',
      accessEmail: options?.accessEmail?.trim() ?? '',
      accessLogoutUrl: options?.accessLogoutUrl?.trim() ?? '',
      publicOrigin: stripTrailingSlashes(options?.publicOrigin),
    },
    options?.devClientEntry,
  );
}

export function renderAudienceSessionNotFoundPage(devClientEntry?: string): string {
  return renderAgoraDocument({ page: 'audience-not-found' }, devClientEntry);
}

export function renderAudiencePageShell(sessionId: string, devClientEntry?: string): string {
  return renderAgoraDocument({ page: 'audience', sessionId }, devClientEntry);
}

export function renderAgoraRevealPluginJs(): string {
  return serializeAgoraRevealRuntimeJs();
}

export function injectAgoraRevealPlugin(html: string): string {
  const injection = `<!-- Agora Reveal.js Audience Synchronization Plugin -->
<script src="/assets/agora-reveal-plugin.js?v=6"></script>
<script>
  if (typeof window !== 'undefined' && window.AgoraRevealSync) {
    window.AgoraRevealSync.init();
  }
</script>`;

  if (/<\/body>/i.test(html)) {
    return html.replace(/<\/body>/i, `${injection}\n</body>`);
  }
  return `${html}\n${injection}`;
}

export function renderProjectorDeckPageShell(
  session: PresentationSession,
  presentation: Presentation,
  devClientEntry?: string,
): string {
  return renderAgoraDocument({ page: 'projector-deck', session, presentation }, devClientEntry);
}

export function renderProjectorFallbackPageShell(
  sessionId: string,
  devClientEntry?: string,
): string {
  return renderAgoraDocument({ page: 'projector-fallback', sessionId }, devClientEntry);
}
