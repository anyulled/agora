import type { AgoraPageBootstrap } from './bootstrap';
import { ThemeProvider } from './components/theme/theme-provider';
import { AdminPage } from './views/admin-page';
import { AudienceNotFoundPage } from './views/audience-not-found-page';
import { AudiencePage } from './views/audience-page';
import { DeckStudioPage } from './views/deck-studio-page';
import { LandingPage } from './views/landing-page';
import { ProjectorDeckPage, ProjectorFallbackPage } from './views/projector-deck-page';
import { ProjectorStagePage } from './views/projector-stage-page';

export function AgoraApp({ bootstrap }: { bootstrap: AgoraPageBootstrap }) {
  return (
    <ThemeProvider defaultTheme="system">
      {bootstrap.page === 'landing' ? (
        <LandingPage adminLoginHref={bootstrap.adminLoginHref} />
      ) : bootstrap.page === 'admin' ? (
        <AdminPage
          localDevToken={bootstrap.localDevToken}
          accessEmail={bootstrap.accessEmail}
          accessLogoutUrl={bootstrap.accessLogoutUrl}
          publicOrigin={bootstrap.publicOrigin}
        />
      ) : bootstrap.page === 'editor' ? (
        <DeckStudioPage
          presentation={bootstrap.presentation}
          themes={bootstrap.themes}
          transitions={bootstrap.transitions}
          localDevToken={bootstrap.localDevToken}
          accessEmail={bootstrap.accessEmail}
          publicOrigin={bootstrap.publicOrigin}
        />
      ) : bootstrap.page === 'audience' ? (
        <AudiencePage sessionId={bootstrap.sessionId} />
      ) : bootstrap.page === 'audience-not-found' ? (
        <AudienceNotFoundPage />
      ) : bootstrap.page === 'projector-stage' ? (
        <ProjectorStagePage
          session={bootstrap.session}
          presentation={bootstrap.presentation}
          token={bootstrap.token}
          hasDeck={bootstrap.hasDeck}
        />
      ) : bootstrap.page === 'projector-deck' ? (
        <ProjectorDeckPage session={bootstrap.session} presentation={bootstrap.presentation} />
      ) : (
        <ProjectorFallbackPage sessionId={bootstrap.sessionId} />
      )}
    </ThemeProvider>
  );
}
