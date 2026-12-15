import type { Presentation, PresentationSession } from '@agora/contracts';
import { renderAgoraPageHtml } from '@agora/web';

export function renderProjectorStage(
  session: PresentationSession,
  presentation: Presentation,
  token: string,
  hasDeck: boolean,
  devClientEntry?: string,
): string {
  return renderAgoraPageHtml(
    { page: 'projector-stage', session, presentation, token, hasDeck },
    devClientEntry ? { devClientEntry } : undefined,
  );
}
