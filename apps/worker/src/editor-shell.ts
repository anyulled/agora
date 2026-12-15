import { type Presentation, REVEAL_THEMES, REVEAL_TRANSITIONS } from '@agora/contracts';
import { renderAgoraPageHtml, stripTrailingSlashes } from '@agora/web';

export interface DeckEditorPageShellOptions {
  localDevToken?: string;
  accessEmail?: string;
  publicOrigin?: string;
  devClientEntry?: string;
}

export function renderDeckEditorPageShell(
  presentation: Presentation,
  options?: DeckEditorPageShellOptions,
): string {
  return renderAgoraPageHtml(
    {
      page: 'editor',
      presentation,
      themes: REVEAL_THEMES,
      transitions: REVEAL_TRANSITIONS,
      localDevToken: options?.localDevToken ?? '',
      accessEmail: options?.accessEmail?.trim() ?? '',
      publicOrigin: stripTrailingSlashes(options?.publicOrigin),
    },
    options?.devClientEntry ? { devClientEntry: options.devClientEntry } : undefined,
  );
}
