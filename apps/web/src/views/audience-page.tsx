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
  Download,
  FileText,
  MessageSquare,
  Radio,
  Send,
  Star,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { ThemeToggle } from '../components/theme/theme-toggle';
import { Badge } from '../components/ui/badge';
import { Button, buttonVariants } from '../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Input, Label, Textarea } from '../components/ui/fields';
import {
  buildSameOriginWsUrl,
  cn,
  readLocalStorage,
  readSessionStorage,
  sanitizeIdentifier,
  writeLocalStorage,
  writeSessionStorage,
} from '../lib/utils';

const REACTION_ITEMS = [
  { emoji: '👍', label: 'Like', aria: 'Thumbs Up' },
  { emoji: '🤔', label: 'Hmm', aria: 'Thinking' },
  { emoji: '❤️', label: 'Clap', aria: 'Love' },
  { emoji: '😴', label: 'Lost', aria: 'Tired' },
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
    <div
      data-session-id={sessionId}
      className="min-h-dvh flex flex-col bg-background text-foreground"
    >
      <header className="sticky top-0 z-30 border-b border-border bg-background/85 backdrop-blur-md">
        <div className="mx-auto flex h-12 max-w-xl items-center justify-between gap-2 px-3.5">
          <div className="flex items-center gap-2 min-w-0">
            <h1 className="text-xs font-bold tracking-tight">Agora Audience</h1>
            <Badge variant="outline" className="truncate max-w-36 font-mono text-[10px]">
              {sessionId}
            </Badge>
          </div>
          <div className="flex items-center gap-2">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2 py-0.5 text-[11px] text-muted-foreground">
              <span
                id="status-pill"
                data-connected={connected ? 'true' : 'false'}
                className={cn(
                  'h-2 w-2 rounded-full',
                  connected ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500',
                )}
              />
              <span id="status-text">
                {joined ? (connected ? 'Live' : 'Reconnecting') : 'Ready'}
              </span>
            </div>
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-3 px-3.5 py-4">
        {feedback ? (
          <output
            aria-live="polite"
            className={cn(
              'block rounded-md border px-3 py-2 text-xs font-medium',
              feedback.error
                ? 'border-destructive/40 bg-destructive/10 text-destructive'
                : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
            )}
          >
            {feedback.text}
          </output>
        ) : null}

        <Card id="join-card" hidden={joined} aria-labelledby="join-sec-heading">
          <CardHeader>
            <CardTitle id="join-sec-heading">Join Live Session</CardTitle>
            <CardDescription>
              Participate anonymously from your phone. Display name is optional.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form id="attendee-join-form" onSubmit={handleJoin} className="flex flex-col gap-2.5">
              <div className="grid gap-1">
                <Label htmlFor="attendee-name">Display Name (optional)</Label>
                <Input
                  id="attendee-name"
                  value={displayName}
                  onChange={(e) => {
                    setDisplayName(e.target.value);
                    writeLocalStorage('agora-attendee-name', e.target.value.trim());
                  }}
                  placeholder="e.g. Robin"
                  maxLength={50}
                  autoComplete="name"
                  className="h-10 text-sm"
                />
              </div>
              <Button type="submit" id="btn-submit-join" size="touch" className="w-full">
                Join Presentation
              </Button>
            </form>
          </CardContent>
        </Card>

        <div id="interactive-card" hidden={!joined} className="flex flex-col gap-3">
          <Card>
            <CardContent className="pt-4">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-1.5">
                {mode === 'follow' ? (
                  <Badge variant="success" className="gap-1">
                    <Radio className="h-3 w-3" aria-hidden="true" />
                    Following Speaker
                  </Badge>
                ) : (
                  <Badge variant="warning">
                    Solo · {soloRevealedIdx + 1} of {revealedSlides.length} revealed
                  </Badge>
                )}

                {revealedSlides.length > 1 ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => {
                      if (mode === 'follow') {
                        setSoloSlideId(speakerSlideId || revealedSlides[0]?.id || null);
                        setMode('solo');
                      } else {
                        setMode('follow');
                        setSoloSlideId(null);
                      }
                    }}
                  >
                    {mode === 'follow' ? 'Browse revealed (Solo)' : 'Re-sync with Speaker'}
                  </Button>
                ) : null}
              </div>

              <div className="rounded-md border border-border bg-secondary/45 px-3 py-3.5 text-center">
                <h2 id="current-slide-title" className="text-base font-bold tracking-tight">
                  {activeSlide
                    ? activeSlide.title || 'Slide'
                    : view?.session.status === 'completed'
                      ? 'Presentation Ended'
                      : 'Waiting for presenter...'}
                </h2>
                <p
                  id="current-slide-meta"
                  className="mt-0.5 text-xs text-muted-foreground tabular-nums"
                >
                  {activeSlide
                    ? `Slide ${activeSlideIdx + 1} of ${slides.length}`
                    : (view?.session.status ?? 'Slide - / -')}
                </p>
              </div>

              {mode === 'solo' ? (
                <div className="mt-2.5 flex items-center justify-between gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="touch"
                    disabled={soloRevealedIdx <= 0}
                    onClick={() => {
                      const prev = revealedSlides[soloRevealedIdx - 1];
                      if (prev) setSoloSlideId(prev.id);
                    }}
                    className="flex-1"
                  >
                    <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                    Previous
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="touch"
                    disabled={soloRevealedIdx < 0 || soloRevealedIdx >= revealedSlides.length - 1}
                    onClick={() => {
                      const next = revealedSlides[soloRevealedIdx + 1];
                      if (next) setSoloSlideId(next.id);
                    }}
                    className="flex-1"
                  >
                    Next
                    <ChevronRight className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </div>
              ) : null}

              {canDownloadPng || canDownloadPdf ? (
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {canDownloadPng && activeSlide ? (
                    <a
                      href={`/api/v1/sessions/${encodeURIComponent(sessionId)}/slides/${encodeURIComponent(activeSlide.id)}/download`}
                      download={`${activeSlide.id}.png`}
                      className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'flex-1')}
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      Slide PNG
                    </a>
                  ) : null}
                  {canDownloadPdf ? (
                    <a
                      href={`/api/v1/sessions/${encodeURIComponent(sessionId)}/download`}
                      download="presentation.pdf"
                      className={cn(buttonVariants({ variant: 'default', size: 'sm' }), 'flex-1')}
                    >
                      <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                      Full Deck PDF
                    </a>
                  ) : null}
                </div>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle id="reactions-heading">Send Reaction</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-4 gap-2">
                {REACTION_ITEMS.map(({ emoji, label, aria }) => (
                  <button
                    key={emoji}
                    type="button"
                    data-reaction={emoji}
                    aria-label={aria}
                    onClick={() => void handleReaction(emoji)}
                    className={cn(
                      'reaction-btn flex min-h-13 cursor-pointer flex-col items-center justify-center rounded-lg border border-border bg-secondary/40 p-1.5 transition-transform hover:bg-secondary focus-visible:outline-2 focus-visible:outline-ring',
                      activeReaction === emoji && 'scale-110 border-primary',
                    )}
                  >
                    <span className="text-xl leading-none" aria-hidden="true">
                      {emoji}
                    </span>
                    <span className="mt-1 text-[10px] font-medium text-muted-foreground">
                      {label}
                    </span>
                  </button>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card id="polls-section" hidden={joined && slidePolls.length === 0}>
            <CardHeader className="pb-2">
              <CardTitle id="polls-heading">Active Polls</CardTitle>
            </CardHeader>
            <CardContent id="polls-container" aria-live="polite" className="grid gap-2.5">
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
                    <div
                      key={poll.pollId}
                      className="rounded-md border border-border bg-secondary/35 p-3"
                    >
                      <div className="mb-2 flex items-start justify-between gap-2">
                        <p className="text-xs font-semibold">{poll.question}</p>
                        {isClosed ? <Badge variant="outline">Closed</Badge> : null}
                      </div>

                      {isRevealed ? (
                        <div className="mb-2.5 grid gap-1.5">
                          {isRating && typeof poll.averageRating === 'number' ? (
                            <Badge variant="default" className="w-fit">
                              <Star className="h-3 w-3" aria-hidden="true" />
                              Average: {poll.averageRating} /{' '}
                              {poll.ratingScale?.max ?? (pollOptions.length || 5)} ({total} votes)
                            </Badge>
                          ) : null}
                          {pollOptions.map((opt) => {
                            const count = poll.countsByOptionId[opt.id] ?? 0;
                            const pct = total > 0 ? Math.round((count / total) * 100) : 0;
                            return (
                              <div key={opt.id} className="grid gap-1 text-xs">
                                <div className="flex justify-between gap-2">
                                  <span>{opt.label || opt.id}</span>
                                  <span className="tabular-nums text-muted-foreground">
                                    {count} ({pct}%)
                                  </span>
                                </div>
                                <div className="h-1.5 overflow-hidden rounded-full bg-secondary">
                                  <div
                                    className="h-full rounded-full bg-primary transition-all"
                                    style={{ width: `${pct}%` }}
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
                                <Button
                                  key={opt.id}
                                  type="button"
                                  variant="outline"
                                  size="touch"
                                  onClick={() => void handleCastPollVote(poll.pollId, [opt.id])}
                                  className="font-bold tabular-nums"
                                >
                                  {opt.id}
                                </Button>
                              ))}
                            </div>
                            {poll.ratingScale?.minLabel || poll.ratingScale?.maxLabel ? (
                              <div className="mt-1 flex justify-between text-[11px] text-muted-foreground">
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
                            className="grid gap-1.5"
                          >
                            {pollOptions.map((opt) => {
                              const checked = selectedMulti.includes(opt.id);
                              return (
                                <label
                                  key={opt.id}
                                  className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-border bg-card px-2.5 py-1.5 text-xs"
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
                            <Button type="submit" size="touch" className="mt-1">
                              Submit Vote
                            </Button>
                          </form>
                        ) : (
                          <div className="grid gap-1.5">
                            {pollOptions.map((opt) => (
                              <Button
                                key={opt.id}
                                type="button"
                                variant="outline"
                                size="touch"
                                onClick={() => void handleCastPollVote(poll.pollId, [opt.id])}
                                className="justify-start text-left"
                              >
                                {opt.label || opt.id}
                              </Button>
                            ))}
                          </div>
                        )
                      ) : isClosed && !isRevealed ? (
                        <p className="text-xs text-muted-foreground">
                          Voting has closed. Results are hidden.
                        </p>
                      ) : voted && !isRevealed ? (
                        <p className="text-xs text-muted-foreground">
                          Vote recorded — waiting for results.
                        </p>
                      ) : null}
                    </div>
                  );
                })
              )}
            </CardContent>
          </Card>

          <Card id="wordcloud-section" hidden={joined && visibleWordClouds.length === 0}>
            <CardHeader className="pb-2">
              <CardTitle id="wc-heading" className="inline-flex items-center gap-1.5">
                <Cloud className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                Word Cloud
              </CardTitle>
            </CardHeader>
            <CardContent id="wordclouds-container" aria-live="polite" className="grid gap-2.5">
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
                    <div
                      key={wc.promptId}
                      className="rounded-md border border-border bg-secondary/35 p-3"
                    >
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <Badge variant={isCurrent ? 'default' : 'secondary'}>
                          {isCurrent ? 'Current Slide' : slideLabel}
                        </Badge>
                        {isClosed ? <Badge variant="outline">Closed</Badge> : null}
                      </div>
                      <p className="mb-2 text-xs font-semibold">{wc.prompt || 'Share a word'}</p>
                      {!isClosed ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            void handleSubmitWordCloud(wc.promptId);
                          }}
                          className="flex gap-1.5"
                        >
                          <Input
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
                            className="h-10 flex-1 text-xs"
                          />
                          <Button type="submit" size="touch">
                            <Send className="h-3.5 w-3.5" aria-hidden="true" />
                            Send
                          </Button>
                        </form>
                      ) : null}
                      {wc.terms.length > 0 ? (
                        <div className="mt-2.5 flex flex-wrap gap-1.5">
                          {wc.terms.slice(0, 12).map((t) => (
                            <Badge key={t.term} variant="secondary">
                              {t.term} <strong className="ml-0.5">({t.count})</strong>
                            </Badge>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  );
                })
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle id="qa-heading" className="inline-flex items-center gap-1.5">
                <MessageSquare className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                {activeSlide?.isQaSlide && view?.session.status === 'live'
                  ? 'Live Q&A'
                  : 'Ask a Question'}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <form id="qa-form" onSubmit={handleAskQuestion} className="grid gap-2">
                <Label htmlFor="qa-content" className="sr-only">
                  Your question
                </Label>
                <Textarea
                  id="qa-content"
                  value={questionText}
                  onChange={(e) => setQuestionText(e.target.value)}
                  maxLength={280}
                  placeholder="Type a question for the presenter..."
                  className="text-sm"
                />
                <div className="flex items-center justify-between gap-2">
                  <span id="qa-counter" className="text-[11px] text-muted-foreground tabular-nums">
                    {questionText.length} / 280
                  </span>
                  <Button type="submit" id="btn-submit-qa" size="touch">
                    Ask
                  </Button>
                </div>
              </form>

              <div id="questions-list" aria-live="polite" className="mt-3 grid gap-1.5">
                {slideQuestions.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No questions asked yet for this slide.
                  </p>
                ) : (
                  slideQuestions.map((q) => (
                    <div
                      key={q.id}
                      className="flex items-center justify-between gap-2.5 rounded-md border border-border bg-secondary/35 px-3 py-2"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-medium leading-snug wrap-anywhere">
                          {q.content}
                        </p>
                        <span className="text-[11px] text-muted-foreground">
                          {q.participantName || 'Anonymous'}
                        </span>
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="touch"
                        onClick={() => void handleUpvoteQuestion(q.id)}
                        className="min-w-13 flex-col gap-0.5 py-1"
                      >
                        <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                        <span className="text-xs font-bold tabular-nums">{q.upvotes || 0}</span>
                      </Button>
                    </div>
                  ))
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      </main>
    </div>
  );
}
