import type { AudienceQuestion, AudienceSafeSessionView, SlideMetadata } from '@agora/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ProjectorStageBootstrap } from '../bootstrap';
import { ThemeToggle } from '../components/theme/theme-toggle';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';

const REVEAL_KEY_CODES: Readonly<Record<string, number>> = {
  ArrowLeft: 37,
  ArrowUp: 38,
  ArrowRight: 39,
  ArrowDown: 40,
  PageUp: 33,
  PageDown: 34,
  ' ': 32,
  Home: 36,
  End: 35,
  n: 78,
  p: 80,
  h: 72,
  k: 75,
  l: 76,
};

export function ProjectorStagePage({
  session,
  presentation,
  token,
  hasDeck,
}: Omit<ProjectorStageBootstrap, 'page'>) {
  const [activePanel, setActivePanel] = useState<'qa' | 'join' | null>(null);
  const [sessionStatus, setSessionStatus] = useState(session.status);
  const [slides, setSlides] = useState<SlideMetadata[]>(presentation.slides ?? []);
  const [currentSlideId, setCurrentSlideId] = useState<string | null>(session.currentSlideId);
  const [questions, setQuestions] = useState<AudienceQuestion[]>([]);
  const [fallbackHtml, setFallbackHtml] = useState('');
  const [selectedQuestion, setSelectedQuestion] = useState<string>('');
  const [stageStatus, setStageStatus] = useState('');
  const [qaStatus, setQaStatus] = useState('');
  const [qaLoadError, setQaLoadError] = useState(false);
  const [endingSession, setEndingSession] = useState(false);
  const [busyQuestionId, setBusyQuestionId] = useState<string | null>(null);

  const frameRef = useRef<HTMLIFrameElement>(null);
  const closeQaRef = useRef<HTMLButtonElement>(null);
  const closeJoinRef = useRef<HTMLButtonElement>(null);
  const toggleQaRef = useRef<HTMLButtonElement>(null);
  const toggleJoinRef = useRef<HTMLButtonElement>(null);
  const clearQuestionRef = useRef<HTMLButtonElement>(null);
  const navigatingRef = useRef(false);
  const refreshVersionRef = useRef(0);
  const activePanelRef = useRef(activePanel);
  activePanelRef.current = activePanel;
  const selectedQuestionRef = useRef(selectedQuestion);
  selectedQuestionRef.current = selectedQuestion;
  const stateRef = useRef({ sessionStatus, slides, currentSlideId });
  stateRef.current = { sessionStatus, slides, currentSlideId };

  const sessionApiPath = `/api/v1/sessions/${encodeURIComponent(session.id)}`;
  const audiencePath = `/audience/${encodeURIComponent(session.id)}`;
  const deckQuery = new URLSearchParams({ sessionId: session.id, token, role: 'stage' });
  const deckSrc = `/deck/${encodeURIComponent(presentation.id)}/index.html?${deckQuery.toString()}`;

  const stageApi = useCallback(
    async <T,>(path: string, method = 'GET', body?: unknown): Promise<T> => {
      const response = await fetch(path, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (!response.ok) {
        throw new Error(`Request failed (${response.status}).`);
      }
      return response.json() as Promise<T>;
    },
    [token],
  );

  const refresh = useCallback(async () => {
    const version = ++refreshVersionRef.current;
    try {
      const next = await stageApi<AudienceSafeSessionView>(sessionApiPath);
      const fragment = !hasDeck
        ? await fetch(`/projector/${encodeURIComponent(session.id)}?fragment=1`).then((res) => {
            if (!res.ok) throw new Error('Slide unavailable');
            return res.text();
          })
        : null;
      if (version !== refreshVersionRef.current) return;
      setSessionStatus(next.session.status);
      setSlides(next.slides ?? []);
      setCurrentSlideId(next.session.currentSlideId);
      setQuestions(next.questions ?? []);
      setQaLoadError(false);
      if (fragment !== null) setFallbackHtml(fragment);
    } catch {
      setQaLoadError(true);
    }
  }, [hasDeck, session.id, sessionApiPath, stageApi]);

  const closePanel = useCallback(() => {
    const prev = activePanelRef.current;
    setActivePanel(null);
    if (prev === 'qa') toggleQaRef.current?.focus();
    if (prev === 'join') toggleJoinRef.current?.focus();
  }, []);

  const openOrTogglePanel = useCallback(
    (panel: 'qa' | 'join') => {
      if (activePanelRef.current === panel) {
        closePanel();
        return;
      }
      setActivePanel(panel);
      if (panel === 'qa') {
        void refresh();
        setTimeout(() => closeQaRef.current?.focus(), 0);
      } else {
        setTimeout(() => closeJoinRef.current?.focus(), 0);
      }
    },
    [closePanel, refresh],
  );

  const hideQuestionBanner = useCallback(() => {
    setSelectedQuestion('');
    toggleQaRef.current?.focus();
  }, []);

  const navigateFallback = useCallback(
    async (key: string) => {
      const snap = stateRef.current;
      if (navigatingRef.current || snap.sessionStatus !== 'live') return;
      const ordered = [...snap.slides].sort((a, b) => a.order - b.order);
      const index = ordered.findIndex((s) => s.id === snap.currentSlideId);
      const current = ordered[index];
      const indexDirections: Record<string, number> = {
        PageUp: -1,
        p: -1,
        PageDown: 1,
        n: 1,
        ' ': 1,
      };
      const horizontal = ({ ArrowLeft: -1, h: -1, ArrowRight: 1, l: 1 } as Record<string, number>)[
        key
      ];
      const vertical = ({ ArrowUp: -1, k: -1, ArrowDown: 1 } as Record<string, number>)[key];

      const target =
        key === 'Home'
          ? ordered[0]
          : key === 'End'
            ? ordered.at(-1)
            : key in indexDirections
              ? ordered[index + (indexDirections[key] ?? 0)]
              : !current
                ? undefined
                : ordered.find((s) =>
                    horizontal
                      ? s.horizontalIndex === current.horizontalIndex + horizontal &&
                        s.verticalIndex === 0
                      : s.horizontalIndex === current.horizontalIndex &&
                        s.verticalIndex === current.verticalIndex + (vertical ?? 0),
                  );
      if (!target || target.id === current?.id) return;
      navigatingRef.current = true;
      try {
        await stageApi(`${sessionApiPath}/slide`, 'POST', {
          slideId: target.id,
          horizontalIndex: target.horizontalIndex,
          verticalIndex: target.verticalIndex,
        });
        await refresh();
      } catch {
        setStageStatus('Could not change slides. Try again.');
      } finally {
        navigatingRef.current = false;
      }
    },
    [refresh, sessionApiPath, stageApi],
  );

  useEffect(() => {
    const handleKey = (event: KeyboardEvent, insideFrame = false) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey
      ) {
        return;
      }
      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
      if (key === 'Escape' && (activePanelRef.current || selectedQuestionRef.current)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (activePanelRef.current) closePanel();
        else hideQuestionBanner();
        return;
      }
      const targetEl = event.target as HTMLElement | null;
      if (targetEl?.closest?.('input, textarea, select, [contenteditable="true"]')) return;

      if (key === 'q' || key === 'j') {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!event.repeat) openOrTogglePanel(key === 'q' ? 'qa' : 'join');
        return;
      }
      if (key === 'f' && !event.repeat && document.fullscreenEnabled) {
        event.preventDefault();
        event.stopImmediatePropagation();
        const change = document.fullscreenElement
          ? document.exitFullscreen()
          : document.documentElement.requestFullscreen();
        void change.catch(() => setStageStatus('Could not change fullscreen mode.'));
        return;
      }
      if (
        insideFrame ||
        !(key in REVEAL_KEY_CODES) ||
        (key === ' ' && targetEl?.closest?.('button, a'))
      ) {
        return;
      }
      const frameWin = frameRef.current?.contentWindow as
        | (Window & { Reveal?: { triggerKey?: (code: number) => void } })
        | null
        | undefined;
      const reveal = frameWin?.Reveal;
      if (reveal?.triggerKey) {
        event.preventDefault();
        reveal.triggerKey(event.shiftKey && key === ' ' ? 80 : (REVEAL_KEY_CODES[key] ?? 39));
      } else if (!hasDeck) {
        event.preventDefault();
        void navigateFallback(event.shiftKey && key === ' ' ? 'p' : key);
      }
    };

    const onWindowKey = (e: KeyboardEvent) => handleKey(e, false);
    const onFrameKey = (e: KeyboardEvent) => handleKey(e, true);
    window.addEventListener('keydown', onWindowKey, true);
    const frame = frameRef.current;
    const attachFrame = () => {
      try {
        frame?.contentWindow?.addEventListener('keydown', onFrameKey, true);
      } catch {
        // Cross-origin guard
      }
    };
    frame?.addEventListener('load', attachFrame);

    return () => {
      window.removeEventListener('keydown', onWindowKey, true);
      frame?.removeEventListener('load', attachFrame);
      try {
        frame?.contentWindow?.removeEventListener('keydown', onFrameKey, true);
      } catch {
        // Ignore unloaded iframe
      }
    };
  }, [closePanel, hasDeck, hideQuestionBanner, navigateFallback, openOrTogglePanel]);

  useEffect(() => {
    let closing = false;
    let socket: WebSocket | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      if (closing) return;
      const proto = window.location.protocol === 'https:' ? 'wss://' : 'ws://';
      socket = new WebSocket(`${proto}${window.location.host}${sessionApiPath}/ws`);
      socket.addEventListener('open', () => void refresh());
      socket.addEventListener('message', (ev) => {
        try {
          const parsed = JSON.parse(String(ev.data)) as { type?: string };
          if (
            parsed.type?.startsWith('question.') ||
            parsed.type === 'slide.changed' ||
            parsed.type === 'session.state' ||
            parsed.type === 'session.completed'
          ) {
            void refresh();
          }
        } catch {
          // Ignore malformed WS messages
        }
      });
      socket.addEventListener('close', () => {
        if (!closing) retryTimer = setTimeout(connect, 2000);
      });
    };

    void refresh();
    connect();

    return () => {
      closing = true;
      if (retryTimer) clearTimeout(retryTimer);
      socket?.close();
    };
  }, [refresh, sessionApiPath]);

  const handleModerateQuestion = async (questionId: string, status: 'answered' | 'dismissed') => {
    setBusyQuestionId(questionId);
    try {
      await stageApi(`${sessionApiPath}/questions/${encodeURIComponent(questionId)}`, 'PATCH', {
        status,
      });
      setQaStatus(status === 'answered' ? 'Question marked answered.' : 'Question dismissed.');
      await refresh();
    } catch {
      setQaStatus('Could not update the question. Try again.');
    } finally {
      setBusyQuestionId(null);
    }
  };

  const handleEndSession = async () => {
    if (!window.confirm('End this live session?')) return;
    setEndingSession(true);
    try {
      await stageApi(`${sessionApiPath}/complete`, 'POST');
      setSessionStatus('completed');
      setStageStatus('Session ended.');
    } catch {
      setStageStatus('Could not end the session. Try again.');
    } finally {
      setEndingSession(false);
    }
  };

  const visibleQuestions = [...questions]
    .filter((q) => q.status !== 'dismissed')
    .sort((a, b) => b.upvotes - a.upvotes);

  return (
    <div className="relative min-h-dvh bg-background text-foreground">
      {hasDeck ? (
        <iframe
          ref={frameRef}
          id="projector-deck-frame"
          src={deckSrc}
          title={`${presentation.title} slide deck`}
          referrerPolicy="no-referrer"
          allowFullScreen
          className="block h-dvh w-full border-0 bg-black"
        />
      ) : (
        <main
          id="stage-fallback"
          aria-live="polite"
          className="grid min-h-dvh place-items-center px-6 py-12 text-center [&_.projector-questions-list]:hidden"
          // biome-ignore lint/security/noDangerouslySetInnerHtml: Trusted sanitized fragment from same-origin Worker /projector/:id?fragment=1
          dangerouslySetInnerHTML={fallbackHtml ? { __html: fallbackHtml } : undefined}
        />
      )}

      <nav
        aria-label="Presentation controls"
        className="fixed top-3 right-3 z-30 flex flex-wrap items-center gap-1.5 rounded-lg border border-border bg-card/85 p-1 shadow-lg backdrop-blur-md"
      >
        <ThemeToggle className="min-h-11 min-w-11 border-0 bg-transparent shadow-none" />
        <button
          ref={toggleQaRef}
          type="button"
          id="toggle-qa"
          className="grid min-h-11 min-w-11 cursor-pointer place-items-center rounded-md text-base transition-colors hover:bg-secondary focus-visible:outline-2 focus-visible:outline-ring"
          aria-expanded={activePanel === 'qa'}
          aria-controls="qa-panel"
          aria-keyshortcuts="Q"
          aria-label="Q&A"
          title="Q&A"
          onClick={() => openOrTogglePanel('qa')}
        >
          <span aria-hidden="true">❔</span>
        </button>
        <button
          ref={toggleJoinRef}
          type="button"
          id="toggle-join"
          className="grid min-h-11 min-w-11 cursor-pointer place-items-center rounded-md text-base transition-colors hover:bg-secondary focus-visible:outline-2 focus-visible:outline-ring"
          aria-expanded={activePanel === 'join'}
          aria-controls="join-panel"
          aria-keyshortcuts="J"
          aria-label="Join QR"
          title="Join QR"
          onClick={() => openOrTogglePanel('join')}
        >
          <span aria-hidden="true">👥</span>
        </button>
        {sessionStatus !== 'completed' ? (
          <button
            type="button"
            id="end-session"
            aria-label="End session"
            title="End session"
            disabled={endingSession}
            onClick={() => void handleEndSession()}
            className="grid min-h-11 min-w-11 cursor-pointer place-items-center rounded-md text-destructive transition-colors hover:bg-destructive/15 focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50"
          >
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="currentColor">
              <rect x="4" y="4" width="12" height="12" rx="2" />
            </svg>
          </button>
        ) : null}
      </nav>

      <aside
        id="qa-panel"
        aria-labelledby="qa-heading"
        hidden={activePanel !== 'qa'}
        className="fixed inset-y-0 right-0 z-40 flex w-[min(100%,26rem)] flex-col overflow-y-auto border-l border-border bg-card p-4 shadow-2xl"
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 id="qa-heading" className="text-sm font-bold tracking-tight">
            Audience Q&amp;A
          </h2>
          <Button
            ref={closeQaRef}
            type="button"
            id="close-qa"
            variant="outline"
            size="sm"
            onClick={closePanel}
          >
            Close
          </Button>
        </div>
        <output id="qa-status" className="mb-2 block text-xs text-muted-foreground">
          {qaStatus}
        </output>
        <ul id="questions" className="grid gap-2">
          {qaLoadError && visibleQuestions.length === 0 ? (
            <li className="text-xs text-destructive">
              Could not load questions. Reopen this panel to try again.
            </li>
          ) : visibleQuestions.length === 0 ? (
            <li className="text-xs text-muted-foreground">No audience questions yet.</li>
          ) : (
            visibleQuestions.map((question) => (
              <li
                key={question.id}
                className="grid gap-2 rounded-md border border-border bg-secondary/35 p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <Badge variant="default">{question.upvotes} votes</Badge>
                  <Badge variant={question.status === 'answered' ? 'success' : 'outline'}>
                    {question.status}
                  </Badge>
                </div>
                <p className="whitespace-pre-wrap text-xs font-medium leading-relaxed wrap-anywhere">
                  {question.content}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  <Button
                    type="button"
                    id={`show-${question.id}`}
                    variant="default"
                    size="xs"
                    onClick={() => {
                      setSelectedQuestion(question.content);
                      setActivePanel(null);
                      setTimeout(() => clearQuestionRef.current?.focus(), 0);
                    }}
                  >
                    Show on screen
                  </Button>
                  {question.status !== 'answered' ? (
                    <Button
                      type="button"
                      id={`answered-${question.id}`}
                      variant="outline"
                      size="xs"
                      disabled={busyQuestionId === question.id}
                      onClick={() => void handleModerateQuestion(question.id, 'answered')}
                    >
                      Mark answered
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    id={`dismissed-${question.id}`}
                    variant="ghost"
                    size="xs"
                    disabled={busyQuestionId === question.id}
                    onClick={() => void handleModerateQuestion(question.id, 'dismissed')}
                  >
                    Dismiss
                  </Button>
                </div>
              </li>
            ))
          )}
        </ul>
      </aside>

      <aside
        id="join-panel"
        aria-labelledby="join-heading"
        hidden={activePanel !== 'join'}
        className="fixed inset-y-0 right-0 z-40 flex w-[min(100%,24rem)] flex-col overflow-y-auto border-l border-border bg-card p-4 shadow-2xl"
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 id="join-heading" className="text-sm font-bold tracking-tight">
            Join the session
          </h2>
          <Button
            ref={closeJoinRef}
            type="button"
            id="close-join"
            variant="outline"
            size="sm"
            onClick={closePanel}
          >
            Close
          </Button>
        </div>
        {session.qrCodeDataUrl ? (
          <img
            className="join-qr mx-auto my-4 block h-auto w-64 rounded-lg border-8 border-white bg-white shadow-md"
            width={320}
            height={320}
            src={session.qrCodeDataUrl}
            alt="Scan to join the session"
          />
        ) : null}
        <a
          href={audiencePath}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-2 rounded-md border border-border bg-secondary/40 px-3 py-2 text-center font-mono text-xs font-semibold text-primary hover:underline wrap-anywhere"
        >
          {session.audienceUrl || audiencePath}
        </a>
      </aside>

      <section
        id="question-display"
        aria-label="Selected audience question"
        hidden={!selectedQuestion}
        className="fixed right-4 bottom-4 left-4 z-30 mx-auto max-w-3xl rounded-xl border border-border bg-card/95 p-4 shadow-2xl backdrop-blur-md"
      >
        <p
          id="selected-question"
          className="mb-3 whitespace-pre-wrap text-lg font-semibold leading-snug sm:text-2xl wrap-anywhere"
        >
          {selectedQuestion}
        </p>
        <Button
          ref={clearQuestionRef}
          type="button"
          id="clear-question"
          variant="outline"
          size="sm"
          onClick={hideQuestionBanner}
        >
          Hide question
        </Button>
      </section>

      <output
        id="stage-status"
        className="fixed bottom-3 left-3 z-40 block rounded-md border border-border bg-card/90 px-2.5 py-1 text-xs font-medium shadow-md empty:hidden"
      >
        {stageStatus}
      </output>
    </div>
  );
}
