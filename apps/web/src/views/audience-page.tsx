import type {
  AudienceMode,
  AudienceQuestion,
  AudienceSafeSessionView,
  ParticipantIdentity,
  PollResultsSummary,
  SlideMetadata,
  WordCloudAggregate,
} from '@agora/contracts';
import {
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Cloud,
  Coffee,
  Download,
  FileText,
  Heart,
  HelpCircle,
  MessageSquare,
  Radio,
  Send,
  Star,
  ThumbsUp,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { ThemeToggle } from '../components/theme/theme-toggle';
import {
  buildSameOriginWsUrl,
  cn,
  readLocalStorage,
  readSessionStorage,
  sanitizeIdentifier,
  writeLocalStorage,
  writeSessionStorage,
} from '../lib/utils';
import '../styles/app-screens.css';

const REACTION_ITEMS = [
  { emoji: String.fromCodePoint(0x1f44d), label: 'Like', aria: 'Thumbs Up', Icon: ThumbsUp },
  { emoji: String.fromCodePoint(0x1f914), label: 'Hmm', aria: 'Thinking', Icon: HelpCircle },
  { emoji: String.fromCodePoint(0x2764, 0xfe0f), label: 'Clap', aria: 'Love', Icon: Heart },
  { emoji: String.fromCodePoint(0x1f634), label: 'Lost', aria: 'Tired', Icon: Coffee },
] as const;

export function AudiencePage({ sessionId }: { sessionId: string }) {
  const tokenKey = `agora-participant-token-${sessionId}`;
  const [participantToken, setParticipantToken] = useState<string>(() =>
    readSessionStorage(tokenKey),
  );
  const [displayName, setDisplayName] = useState<string>(() =>
    readLocalStorage('agora-attendee-name'),
  );
  const [connected, setConnected] = useState(false);
  const [mode, setMode] = useState<AudienceMode>('follow');
  const [soloSlideId, setSoloSlideId] = useState<string | null>(null);
  const [view, setView] = useState<AudienceSafeSessionView | null>(null);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean } | null>(null);
  const [questionText, setQuestionText] = useState('');
  const [activeReaction, setActiveReaction] = useState<string | null>(null);
  const [multiSelections, setMultiSelections] = useState<Record<string, string[]>>({});
  const [wordInputs, setWordInputs] = useState<Record<string, string>>({});
  const [votedPolls, setVotedPolls] = useState<Record<string, boolean>>({});
  const tokenRef = useRef(participantToken);
  tokenRef.current = participantToken;

  useEffect(() => {
    const savedToken = readSessionStorage(tokenKey);
    if (savedToken) setParticipantToken(savedToken);
    const savedName = readLocalStorage('agora-attendee-name');
    if (savedName) setDisplayName(savedName);
  }, [tokenKey]);

  const apiFetch = useCallback(async <T,>(path: string, options: RequestInit = {}): Promise<T> => {
    const headers = new Headers(options.headers);
    if (!headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    if (tokenRef.current) {
      headers.set('x-participant-token', tokenRef.current);
    }
    const res = await fetch(`/api/v1${path}`, { ...options, headers });
    const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
    if (!res.ok) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    return data;
  }, []);

  const refreshState = useCallback(async () => {
    try {
      const next = await apiFetch<AudienceSafeSessionView>(
        `/sessions/${encodeURIComponent(sessionId)}`,
      );
      if (!next?.session) return;
      setView(next);
      const votedMap: Record<string, boolean> = {};
      for (const poll of next.activePolls ?? []) {
        if (readSessionStorage(`agora-voted-${sessionId}-${poll.pollId}`)) {
          votedMap[poll.pollId] = true;
        }
      }
      setVotedPolls((prev) => ({ ...prev, ...votedMap }));
    } catch {
      // Ignore transient refresh failures during reconnection
    }
  }, [apiFetch, sessionId]);

  useEffect(() => {
    const safeSessionId = sanitizeIdentifier(sessionId);
    const safeToken = sanitizeIdentifier(participantToken);
    if (!safeSessionId || !safeToken) return;
    let closed = false;
    let ws: WebSocket | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let retryCount = 0;

    const connect = () => {
      if (closed) return;
      const wsUrl = buildSameOriginWsUrl(
        `/api/v1/sessions/${encodeURIComponent(safeSessionId)}/ws`,
        { token: safeToken },
      );
      ws = new WebSocket(wsUrl);
      ws.addEventListener('open', () => {
        retryCount = 0;
        setConnected(true);
        void refreshState();
      });
      ws.addEventListener('message', () => {
        void refreshState();
      });
      ws.addEventListener('close', () => {
        setConnected(false);
        if (closed) return;
        const delay = Math.min(1000 * 2 ** retryCount, 10_000);
        retryCount += 1;
        retryTimer = setTimeout(connect, delay);
      });
    };

    void refreshState();
    connect();
    const pollInterval = setInterval(() => void refreshState(), 3500);

    return () => {
      closed = true;
      if (retryTimer) clearTimeout(retryTimer);
      clearInterval(pollInterval);
      ws?.close();
    };
  }, [participantToken, refreshState, sessionId]);

  const slides: SlideMetadata[] = view?.slides ?? [];
  const revealedIds = view?.session.revealedSlideIds ?? [];
  const revealedSlides = slides.filter((s) => revealedIds.includes(s.id));
  const speakerSlideId = view?.session.currentSlideId ?? '';
  const activeSlideId =
    mode === 'solo' && soloSlideId && revealedIds.includes(soloSlideId)
      ? soloSlideId
      : speakerSlideId;
  const activeSlideIdx = slides.findIndex((s) => s.id === activeSlideId);
  const activeSlide = activeSlideIdx >= 0 ? slides[activeSlideIdx] : null;
  const soloRevealedIdx = revealedSlides.findIndex((s) => s.id === activeSlideId);

  const canDownloadPng = Boolean(
    activeSlide &&
      revealedIds.includes(activeSlide.id) &&
      view?.availablePngSlideIds.includes(activeSlide.id),
  );
  const canDownloadPdf = Boolean(view?.pdfAvailable && view?.session.pdfDownloadUnlocked);

  const handleJoin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = displayName.trim();
    writeLocalStorage('agora-attendee-name', trimmed);
    try {
      const participant = await apiFetch<ParticipantIdentity>(
        `/sessions/${encodeURIComponent(sessionId)}/join`,
        {
          method: 'POST',
          body: JSON.stringify({ displayName: trimmed || undefined }),
        },
      );
      writeSessionStorage(tokenKey, participant.token);
      setParticipantToken(participant.token);
      setFeedback(null);
    } catch (err) {
      setFeedback({
        text: `Failed to join: ${err instanceof Error ? err.message : 'Unknown error'}`,
        error: true,
      });
    }
  };

  const handleReaction = async (emoji: string) => {
    if (!activeSlideId) return;
    setActiveReaction(emoji);
    setTimeout(() => setActiveReaction((cur) => (cur === emoji ? null : cur)), 180);
    try {
      await apiFetch(`/sessions/${encodeURIComponent(sessionId)}/reactions`, {
        method: 'POST',
        body: JSON.stringify({ slideId: activeSlideId, reaction: emoji }),
      });
    } catch {
      // Rate-limited reactions drop silently
    }
  };

  const handleCastPollVote = async (pollId: string, selectedOptionIds: string[]) => {
    try {
      await apiFetch(
        `/sessions/${encodeURIComponent(sessionId)}/polls/${encodeURIComponent(pollId)}/vote`,
        {
          method: 'POST',
          body: JSON.stringify({ selectedOptionIds }),
        },
      );
      writeSessionStorage(`agora-voted-${sessionId}-${pollId}`, '1');
      setVotedPolls((prev) => ({ ...prev, [pollId]: true }));
      setFeedback({ text: 'Vote recorded.' });
      await refreshState();
    } catch (err) {
      setFeedback({
        text: err instanceof Error ? err.message : 'Could not submit vote.',
        error: true,
      });
    }
  };

  const handleSubmitWordCloud = async (promptId: string) => {
    const term = (wordInputs[promptId] ?? '').trim();
    if (!term) return;
    try {
      await apiFetch(
        `/sessions/${encodeURIComponent(sessionId)}/wordclouds/${encodeURIComponent(promptId)}/submit`,
        {
          method: 'POST',
          body: JSON.stringify({ term }),
        },
      );
      setWordInputs((prev) => ({ ...prev, [promptId]: '' }));
      await refreshState();
    } catch (err) {
      setFeedback({
        text: err instanceof Error ? err.message : 'Could not submit response.',
        error: true,
      });
    }
  };

  const handleAskQuestion = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const content = questionText.trim();
    if (!content || !activeSlideId) return;
    try {
      await apiFetch(`/sessions/${encodeURIComponent(sessionId)}/questions`, {
        method: 'POST',
        body: JSON.stringify({ slideId: activeSlideId, content }),
      });
      setQuestionText('');
      setFeedback({ text: 'Question sent.' });
      await refreshState();
    } catch (err) {
      setFeedback({
        text: err instanceof Error ? err.message : 'Could not submit question.',
        error: true,
      });
    }
  };

  const handleUpvoteQuestion = async (questionId: string) => {
    try {
      await apiFetch(
        `/sessions/${encodeURIComponent(sessionId)}/questions/${encodeURIComponent(questionId)}/upvote`,
        { method: 'POST' },
      );
      await refreshState();
    } catch (err) {
      setFeedback({
        text: err instanceof Error ? err.message : 'Could not update vote.',
        error: true,
      });
    }
  };

  const slidePolls: PollResultsSummary[] = (view?.activePolls ?? []).filter(
    (p) => p.slideId === activeSlideId && p.status !== 'draft',
  );

  const slideTitleMap = new Map(slides.map((s) => [s.id, s.title]));
  const visibleWordClouds: WordCloudAggregate[] = (view?.activeWordClouds ?? [])
    .filter((wc) => {
      const revealed = wc.slideId === activeSlideId || revealedIds.includes(wc.slideId);
      return revealed && (wc.status === 'open' || wc.terms.length > 0);
    })
    .sort((a, b) => {
      if (a.slideId === activeSlideId && b.slideId !== activeSlideId) return -1;
      if (b.slideId === activeSlideId && a.slideId !== activeSlideId) return 1;
      return 0;
    });

  const slideQuestions: AudienceQuestion[] = (view?.questions ?? []).filter(
    (q) => q.slideId === activeSlideId && q.status !== 'dismissed',
  );

  const joined = Boolean(participantToken);

  return (
    <div data-session-id={sessionId} className="wf-app min-h-dvh flex flex-col">
      <header className="wf-app-header">
        <div className="mx-auto flex w-full max-w-xl items-center justify-between gap-2 px-4 wf-app-header__inner">
          <div className="wf-app-brand">
            <h1 className="wf-app-brand__title">Agora Audience</h1>
            <span className="wf-app-chip truncate max-w-36">{sessionId}</span>
          </div>
          <div className="flex items-center gap-2">
            <div className="wf-app-chip">
              <span
                id="status-pill"
                data-connected={connected ? 'true' : 'false'}
                className={cn('wf-app-dot', connected ? 'wf-app-dot--live' : 'wf-app-dot--wait')}
              />
              <span id="status-text">
                {joined ? (connected ? 'Live' : 'Reconnecting') : 'Ready'}
              </span>
            </div>
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-4 px-4 py-4">
        {feedback ? (
          <output
            aria-live="polite"
            className={cn('wf-app-feedback block', feedback.error && 'wf-app-feedback--error')}
          >
            {feedback.text}
          </output>
        ) : null}

        <section
          id="join-card"
          hidden={joined}
          aria-labelledby="join-sec-heading"
          className="wf-app-panel grid gap-3"
        >
          <div className="grid gap-1">
            <h2 id="join-sec-heading" className="text-lg font-extrabold">
              Join Live Session
            </h2>
            <p className="text-xs text-muted-foreground">
              Participate anonymously from your phone. Display name is optional.
            </p>
          </div>
          <form id="attendee-join-form" onSubmit={handleJoin} className="grid gap-3">
            <div className="grid gap-1.5">
              <label htmlFor="attendee-name" className="text-xs font-medium">
                Display Name (optional)
              </label>
              <input
                id="attendee-name"
                value={displayName}
                onChange={(e) => {
                  setDisplayName(e.target.value);
                  writeLocalStorage('agora-attendee-name', e.target.value.trim());
                }}
                placeholder="e.g. Robin"
                maxLength={50}
                autoComplete="name"
                className="wf-app-input"
              />
            </div>
            <button
              type="submit"
              id="btn-submit-join"
              className="wf-app-btn wf-app-btn--primary w-full"
            >
              Join Presentation
            </button>
          </form>
        </section>

        <div id="interactive-card" hidden={!joined} className="flex flex-col gap-4">
          <section aria-labelledby="current-slide-title" className="wf-app-plate grid gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              {mode === 'follow' ? (
                <span className="wf-app-chip wf-app-chip--live">
                  <Radio className="h-3 w-3" aria-hidden="true" />
                  <span>Following Speaker</span>
                </span>
              ) : (
                <span className="wf-app-chip wf-app-chip--warn">
                  Solo · {soloRevealedIdx + 1} of {revealedSlides.length} revealed
                </span>
              )}

              {revealedSlides.length > 1 ? (
                <button
                  type="button"
                  onClick={() => {
                    if (mode === 'follow') {
                      setSoloSlideId(speakerSlideId || revealedSlides[0]?.id || null);
                      setMode('solo');
                    } else {
                      setMode('follow');
                      setSoloSlideId(null);
                    }
                  }}
                  className="wf-app-btn wf-app-btn--compact border-current text-current hover:bg-white hover:text-black"
                >
                  {mode === 'follow' ? 'Browse revealed (Solo)' : 'Re-sync with Speaker'}
                </button>
              ) : null}
            </div>

            <div className="grid gap-1 py-1">
              <h2 id="current-slide-title" className="text-xl font-extrabold">
                {activeSlide
                  ? activeSlide.title || 'Slide'
                  : view?.session.status === 'completed'
                    ? 'Presentation Ended'
                    : 'Waiting for presenter...'}
              </h2>
              <p id="current-slide-meta" className="wf-app-plate__sub num">
                {activeSlide
                  ? `Slide ${activeSlideIdx + 1} of ${slides.length}`
                  : (view?.session.status ?? 'Slide - / -')}
              </p>
            </div>

            {mode === 'solo' ? (
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={soloRevealedIdx <= 0}
                  onClick={() => {
                    const prev = revealedSlides[soloRevealedIdx - 1];
                    if (prev) setSoloSlideId(prev.id);
                  }}
                  className="wf-app-btn flex-1 border-current text-current hover:bg-white hover:text-black"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                  <span>Previous</span>
                </button>
                <button
                  type="button"
                  disabled={soloRevealedIdx < 0 || soloRevealedIdx >= revealedSlides.length - 1}
                  onClick={() => {
                    const next = revealedSlides[soloRevealedIdx + 1];
                    if (next) setSoloSlideId(next.id);
                  }}
                  className="wf-app-btn flex-1 border-current text-current hover:bg-white hover:text-black"
                >
                  <span>Next</span>
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            ) : null}

            {canDownloadPng || canDownloadPdf ? (
              <div className="flex flex-wrap gap-2">
                {canDownloadPng && activeSlide ? (
                  <a
                    href={`/api/v1/sessions/${encodeURIComponent(sessionId)}/slides/${encodeURIComponent(activeSlide.id)}/download`}
                    download={`${activeSlide.id}.png`}
                    className="wf-app-btn wf-app-btn--compact flex-1 border-current text-current hover:bg-white hover:text-black"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Slide PNG</span>
                  </a>
                ) : null}
                {canDownloadPdf ? (
                  <a
                    href={`/api/v1/sessions/${encodeURIComponent(sessionId)}/download`}
                    download="presentation.pdf"
                    className="wf-app-btn wf-app-btn--compact wf-app-btn--primary flex-1"
                  >
                    <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Full Deck PDF</span>
                  </a>
                ) : null}
              </div>
            ) : null}
          </section>

          <section aria-labelledby="reactions-heading" className="wf-app-panel--coral grid gap-3">
            <h2 id="reactions-heading" className="text-sm font-extrabold">
              Send Reaction
            </h2>
            <div className="grid grid-cols-4 gap-2">
              {REACTION_ITEMS.map(({ emoji, label, aria, Icon }) => (
                <button
                  key={emoji}
                  type="button"
                  data-reaction={emoji}
                  data-active={activeReaction === emoji ? 'true' : 'false'}
                  aria-label={aria}
                  onClick={() => void handleReaction(emoji)}
                  className="wf-app-reaction"
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  <span>{label}</span>
                </button>
              ))}
            </div>
          </section>

          <section
            id="polls-section"
            aria-labelledby="polls-heading"
            hidden={joined && slidePolls.length === 0}
            className="wf-app-panel--indigo grid gap-3"
          >
            <h2 id="polls-heading" className="text-sm font-extrabold">
              Active Polls
            </h2>
            <div id="polls-container" aria-live="polite" className="grid gap-3">
              {slidePolls.length === 0 ? (
                <p className="text-xs text-muted-foreground">No open polls on this slide.</p>
              ) : (
                slidePolls.map((poll) => {
                  const pollOptions = poll.options ?? [];
                  const total = poll.totalResponses || 0;
                  const isClosed = poll.status === 'closed';
                  const isRevealed = poll.resultsRevealed;
                  const voted = Boolean(votedPolls[poll.pollId]);
                  const isRating = poll.type === 'rating';
                  const isMultiple =
                    poll.type === 'multiple-choice' || (poll.type as string) === 'multiple';
                  const selectedMulti = multiSelections[poll.pollId] ?? [];

                  const showVotingControls =
                    !isClosed && !voted && (!isRevealed || poll.pollId.startsWith('deck-poll-'));

                  return (
                    <div key={poll.pollId} className="wf-app-subpanel grid gap-3">
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-xs font-extrabold">{poll.question}</p>
                        {isClosed ? <span className="wf-app-chip">Closed</span> : null}
                      </div>

                      {isRevealed ? (
                        <div className="grid gap-2">
                          {isRating && typeof poll.averageRating === 'number' ? (
                            <span className="wf-app-chip wf-app-chip--live w-fit">
                              <Star className="h-3 w-3" aria-hidden="true" />
                              <span>
                                Average: {poll.averageRating} /{' '}
                                {poll.ratingScale?.max ?? (pollOptions.length || 5)} ({total} votes)
                              </span>
                            </span>
                          ) : null}
                          {pollOptions.map((opt) => {
                            const count = poll.countsByOptionId[opt.id] ?? 0;
                            const pct = total > 0 ? Math.round((count / total) * 100) : 0;
                            return (
                              <div key={opt.id} className="grid gap-1 text-xs">
                                <div className="flex justify-between gap-2">
                                  <span>{opt.label || opt.id}</span>
                                  <span className="num text-muted-foreground">
                                    {count} ({pct}%)
                                  </span>
                                </div>
                                <div className="wf-app-bar-track">
                                  <div
                                    className="wf-app-bar-fill"
                                    style={{ transform: `scaleX(${pct / 100})` }}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ) : null}

                      {showVotingControls ? (
                        isRating ? (
                          <div>
                            <div className="grid grid-cols-5 gap-1.5 sm:grid-cols-10">
                              {pollOptions.map((opt) => (
                                <button
                                  key={opt.id}
                                  type="button"
                                  onClick={() => void handleCastPollVote(poll.pollId, [opt.id])}
                                  className="wf-app-btn num"
                                >
                                  {opt.id}
                                </button>
                              ))}
                            </div>
                            {poll.ratingScale?.minLabel || poll.ratingScale?.maxLabel ? (
                              <div className="mt-1 flex justify-between text-xs text-muted-foreground">
                                <span>{poll.ratingScale?.minLabel ?? ''}</span>
                                <span>{poll.ratingScale?.maxLabel ?? ''}</span>
                              </div>
                            ) : null}
                          </div>
                        ) : isMultiple ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              if (selectedMulti.length === 0) {
                                setFeedback({ text: 'Select at least one option.', error: true });
                                return;
                              }
                              void handleCastPollVote(poll.pollId, selectedMulti);
                            }}
                            className="grid gap-2"
                          >
                            {pollOptions.map((opt) => {
                              const checked = selectedMulti.includes(opt.id);
                              return (
                                <label
                                  key={opt.id}
                                  className="flex min-h-11 cursor-pointer items-center gap-2 border border-border bg-card px-3 py-2 text-xs"
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={(e) => {
                                      setMultiSelections((prev) => {
                                        const cur = prev[poll.pollId] ?? [];
                                        return {
                                          ...prev,
                                          [poll.pollId]: e.target.checked
                                            ? [...cur, opt.id]
                                            : cur.filter((id) => id !== opt.id),
                                        };
                                      });
                                    }}
                                  />
                                  <span>{opt.label || opt.id}</span>
                                </label>
                              );
                            })}
                            <button type="submit" className="wf-app-btn wf-app-btn--primary mt-1">
                              Submit Vote
                            </button>
                          </form>
                        ) : (
                          <div className="grid gap-2">
                            {pollOptions.map((opt) => (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => void handleCastPollVote(poll.pollId, [opt.id])}
                                className="wf-app-btn justify-start text-left"
                              >
                                {opt.label || opt.id}
                              </button>
                            ))}
                          </div>
                        )
                      ) : isClosed && !isRevealed ? (
                        <p className="text-xs text-muted-foreground">
                          Voting has closed. Results are hidden.
                        </p>
                      ) : voted && !isRevealed ? (
                        <p className="text-xs text-muted-foreground">
                          Vote recorded: waiting for results.
                        </p>
                      ) : null}
                    </div>
                  );
                })
              )}
            </div>
          </section>

          <section
            id="wordcloud-section"
            aria-labelledby="wc-heading"
            hidden={joined && visibleWordClouds.length === 0}
            className="wf-app-panel grid gap-3"
          >
            <h2 id="wc-heading" className="inline-flex items-center gap-1.5 text-sm font-extrabold">
              <Cloud className="h-4 w-4" aria-hidden="true" />
              <span>Word Cloud</span>
            </h2>
            <div id="wordclouds-container" aria-live="polite" className="grid gap-3">
              {visibleWordClouds.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No active word clouds on this slide.
                </p>
              ) : (
                visibleWordClouds.map((wc) => {
                  const isCurrent = wc.slideId === activeSlideId;
                  const isClosed = wc.status !== 'open';
                  const slideLabel = slideTitleMap.get(wc.slideId) || wc.slideId;
                  return (
                    <div key={wc.promptId} className="wf-app-subpanel grid gap-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className={cn('wf-app-chip', isCurrent && 'wf-app-chip--live')}>
                          {isCurrent ? 'Current Slide' : slideLabel}
                        </span>
                        {isClosed ? <span className="wf-app-chip">Closed</span> : null}
                      </div>
                      <p className="text-xs font-extrabold">{wc.prompt || 'Share a word'}</p>
                      {!isClosed ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            void handleSubmitWordCloud(wc.promptId);
                          }}
                          className="flex gap-2"
                        >
                          <input
                            value={wordInputs[wc.promptId] ?? ''}
                            onChange={(e) =>
                              setWordInputs((prev) => ({
                                ...prev,
                                [wc.promptId]: e.target.value,
                              }))
                            }
                            maxLength={60}
                            placeholder="Enter a word or short phrase..."
                            required
                            className="wf-app-input flex-1"
                          />
                          <button type="submit" className="wf-app-btn wf-app-btn--primary">
                            <Send className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Send</span>
                          </button>
                        </form>
                      ) : null}
                      {wc.terms.length > 0 ? (
                        <div className="flex flex-wrap gap-1.5">
                          {wc.terms.slice(0, 12).map((t) => (
                            <span key={t.term} className="wf-app-chip num">
                              {t.term} <strong>({t.count})</strong>
                            </span>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  );
                })
              )}
            </div>
          </section>

          <section aria-labelledby="qa-heading" className="wf-app-panel grid gap-3">
            <h2 id="qa-heading" className="inline-flex items-center gap-1.5 text-sm font-extrabold">
              <MessageSquare className="h-4 w-4" aria-hidden="true" />
              <span>
                {activeSlide?.isQaSlide && view?.session.status === 'live'
                  ? 'Live Q&A'
                  : 'Ask a Question'}
              </span>
            </h2>
            <form id="qa-form" onSubmit={handleAskQuestion} className="grid gap-2">
              <label htmlFor="qa-content" className="visually-hidden">
                Your question
              </label>
              <textarea
                id="qa-content"
                value={questionText}
                onChange={(e) => setQuestionText(e.target.value)}
                maxLength={280}
                placeholder="Type a question for the presenter..."
                className="wf-app-textarea"
              />
              <div className="flex items-center justify-between gap-2">
                <span id="qa-counter" className="text-xs text-muted-foreground num">
                  {questionText.length} / 280
                </span>
                <button type="submit" id="btn-submit-qa" className="wf-app-btn wf-app-btn--primary">
                  Ask
                </button>
              </div>
            </form>

            <div id="questions-list" aria-live="polite" className="grid gap-2">
              {slideQuestions.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No questions asked yet for this slide.
                </p>
              ) : (
                slideQuestions.map((q) => (
                  <div
                    key={q.id}
                    className="wf-app-subpanel flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium leading-snug wrap-anywhere">{q.content}</p>
                      <span className="text-xs text-muted-foreground">
                        {q.participantName || 'Anonymous'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleUpvoteQuestion(q.id)}
                      className="wf-app-btn min-w-13 flex-col gap-0.5 py-1"
                    >
                      <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                      <span className="text-xs font-extrabold num">{q.upvotes || 0}</span>
                    </button>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
