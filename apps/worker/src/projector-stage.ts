import type { Presentation, PresentationSession } from '@agora/contracts';
import { renderAgoraDocument } from './web-shells';

export function renderProjectorStage(
  session: PresentationSession,
  presentation: Presentation,
  token: string,
  hasDeck: boolean,
  devClientEntry?: string,
): string {
  return renderAgoraDocument(
    { page: 'projector-stage', session, presentation, token, hasDeck },
    devClientEntry,
  );
}
