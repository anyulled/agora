import type { Presentation, PresentationSession } from '@agora/contracts';
import {
  type RenderDocumentOptions,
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

function docOpts(devClientEntry?: string): RenderDocumentOptions | undefined {
  return devClientEntry ? { devClientEntry } : undefined;
}

export function renderLandingPageShell(adminLoginHref: string, devClientEntry?: string): string {
  return renderAgoraPageHtml({ page: 'landing', adminLoginHref }, docOpts(devClientEntry));
}

export function renderAdminPageShell(options?: AdminPageShellOptions): string {
  return renderAgoraPageHtml(
    {
      page: 'admin',
      localDevToken: options?.localDevToken ?? '',
      accessEmail: options?.accessEmail?.trim() ?? '',
      accessLogoutUrl: options?.accessLogoutUrl?.trim() ?? '',
      publicOrigin: stripTrailingSlashes(options?.publicOrigin),
    },
    docOpts(options?.devClientEntry),
  );
}

export function renderAudienceSessionNotFoundPage(devClientEntry?: string): string {
  return renderAgoraPageHtml({ page: 'audience-not-found' }, docOpts(devClientEntry));
}

export function renderAudiencePageShell(sessionId: string, devClientEntry?: string): string {
  return renderAgoraPageHtml({ page: 'audience', sessionId }, docOpts(devClientEntry));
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
  return renderAgoraPageHtml(
    { page: 'projector-deck', session, presentation },
    docOpts(devClientEntry),
  );
}

export function renderProjectorFallbackPageShell(
  sessionId: string,
  devClientEntry?: string,
): string {
  return renderAgoraPageHtml({ page: 'projector-fallback', sessionId }, docOpts(devClientEntry));
}
