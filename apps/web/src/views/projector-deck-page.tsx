import type {
  AudienceQuestion,
  AudienceSafeSessionView,
  PollResultsSummary,
  SlideMetadata,
} from '@agora/contracts';
import { MessageSquare, Users, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ProjectorDeckBootstrap } from '../bootstrap';
import { ThemeToggle } from '../components/theme/theme-toggle';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { buildSameOriginWsUrl, sanitizeIdentifier } from '../lib/utils';

interface FloatingEmoji {
  id: number;
  emoji: string;
  leftPercent: number;
}

export function ProjectorDeckPage({ session, presentation }: Omit<ProjectorDeckBootstrap, 'page'>) {
  const [attendeeCount, setAttendeeCount] = useState<number>(session.connectedParticipants ?? 0);
  const [liveQuestions, setLiveQuestions] = useState<AudienceQuestion[]>([]);
  const [floatingReactions, setFloatingReactions] = useState<FloatingEmoji[]>([]);
  const [activePollSummary, setActivePollSummary] = useState<PollResultsSummary | null>(null);
  const [pollOpen, setPollOpen] = useState(false);
  const [qaOpen, setQaOpen] = useState(false);

  const frameRef = useRef<HTMLIFrameElement>(null);
  const nextReactionIdRef = useRef(1);

  const qrSrc =
    session.qrCodeDataUrl ||
    `data:image/svg+xml;utf8,${encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#fff"/><text y="50" font-size="8" fill="#000">Agora QR</text></svg>',
    )}`;

  useEffect(() => {
    fetch(`/api/v1/sessions/${encodeURIComponent(session.id)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            questions?: AudienceQuestion[];
            session?: { connectedParticipants?: number };
          } | null,
        ) => {
          if (!data) return;
          if (Array.isArray(data.questions)) setLiveQuestions(data.questions);
          if (typeof data.session?.connectedParticipants === 'number') {
            setAttendeeCount(data.session.connectedParticipants);
          }
        },
      )
      .catch(() => {});
  }, [session.id]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const navKeys = [
        'ArrowRight',
        'ArrowLeft',
        'ArrowUp',
        'ArrowDown',
        ' ',
        'PageDown',
        'PageUp',
      ];
      if (!navKeys.includes(event.key)) return;
      const win = frameRef.current?.contentWindow as
        | (Window & {
            Reveal?: {
              next: () => void;
              prev: () => void;
              up: () => void;
              down: () => void;
            };
          })
        | null
        | undefined;
      if (!win) return;
      try {
        if (win.Reveal) {
          if (event.key === 'ArrowRight' || event.key === ' ' || event.key === 'PageDown') {
            win.Reveal.next();
          } else if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
            win.Reveal.prev();
          } else if (event.key === 'ArrowDown') {
            win.Reveal.down();
          } else if (event.key === 'ArrowUp') {
            win.Reveal.up();
          }
        }
        win.dispatchEvent(
          new KeyboardEvent('keydown', { key: event.key, code: event.code, bubbles: true }),
        );
      } catch {
        // Ignore cross-frame error
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    let closed = false;
    let ws: WebSocket | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let retryDelay = 1000;

    const spawnReaction = (emoji: string) => {
      if (!emoji) return;
      const id = nextReactionIdRef.current++;
      const leftPercent = 70 + Math.random() * 24;
      setFloatingReactions((prev) => [...prev, { id, emoji, leftPercent }]);
      setTimeout(() => {
        setFloatingReactions((prev) => prev.filter((item) => item.id !== id));
      }, 3000);
    };

    const connect = () => {
      if (closed) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${proto}//${window.location.host}/api/v1/sessions/${encodeURIComponent(session.id)}/ws?role=projection`;
      ws = new WebSocket(url);
      ws.addEventListener('open', () => {
        retryDelay = 1000;
      });
      ws.addEventListener('message', (ev) => {
        try {
          const event = JSON.parse(String(ev.data)) as {
            type?: string;
            payload?: Record<string, unknown>;
          };
          if (!event?.type) return;

          if (event.type === 'slide.changed' && event.payload) {
            const h = Number(event.payload.horizontalIndex ?? 0);
            const v = Number(event.payload.verticalIndex ?? 0);
            const win = frameRef.current?.contentWindow as
              | (Window & { Reveal?: { slide: (ih: number, iv: number) => void } })
              | null
              | undefined;
            win?.Reveal?.slide(h, v);
          } else if (event.type === 'reaction.added' && event.payload) {
            spawnReaction(String(event.payload.reaction ?? ''));
          } else if (event.type === 'poll.results' && event.payload) {
            const raw =
              (event.payload.summary as PollResultsSummary | undefined) ??
              (event.payload as unknown as PollResultsSummary);
            if (raw.resultsRevealed && !String(raw.pollId ?? '').startsWith('deck-poll-')) {
              setActivePollSummary(raw);
              setPollOpen(true);
            }
          } else if (event.type === 'question.submitted' && event.payload) {
            const incoming = event.payload as unknown as AudienceQuestion;
            setLiveQuestions((prev) => prev.filter((q) => q.id !== incoming.id).concat(incoming));
          } else if (event.type === 'question.updated' && event.payload) {
            const incoming = event.payload as unknown as AudienceQuestion;
            setLiveQuestions((prev) =>
              prev.map((q) => (q.id === incoming.id ? { ...q, ...incoming } : q)),
            );
          } else if (event.type === 'question.upvoted' && event.payload) {
            const qid = String(event.payload.questionId ?? '');
            const votes = Number(event.payload.voteCount ?? event.payload.upvotes ?? 0);
            setLiveQuestions((prev) =>
              prev.map((q) => (q.id === qid ? { ...q, upvotes: votes } : q)),
            );
          } else if (
            (event.type === 'session.joined' || event.type === 'session.state') &&
            typeof event.payload?.connectedParticipants === 'number'
          ) {
            setAttendeeCount(event.payload.connectedParticipants);
          }
        } catch {
          // Ignore malformed WS events
        }
      });
      ws.addEventListener('close', () => {
        if (closed) return;
        retryTimer = setTimeout(connect, retryDelay);
        retryDelay = Math.min(retryDelay * 2, 10_000);
      });
    };

    connect();
    return () => {
      closed = true;
      if (retryTimer) clearTimeout(retryTimer);
      ws?.close();
    };
  }, [session.id]);

  const pendingQuestions = [...liveQuestions]
    .filter((q) => q.status !== 'dismissed')
    .sort((a, b) => (b.upvotes || 0) - (a.upvotes || 0));

  const totalPollVotes = activePollSummary?.totalResponses ?? 0;

  return (
    <div className="relative h-dvh w-screen overflow-hidden bg-black text-foreground">
      <iframe
        ref={frameRef}
        id="projector-deck-frame"
        src={`/deck/${encodeURIComponent(presentation.id)}/index.html?sessionId=${encodeURIComponent(session.id)}&role=projection`}
        title={`${presentation.title} slide deck`}
        allow="autoplay; fullscreen"
        className="fixed inset-0 z-10 h-dvh w-screen border-0 bg-black"
      />

      <div
        id="reaction-stream"
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-50 overflow-hidden"
      >
        {floatingReactions.map((item) => (
          <div key={item.id} className="floating-reaction" style={{ left: `${item.leftPercent}%` }}>
            {item.emoji}
          </div>
        ))}
      </div>

      <aside
        id="projector-hud"
        aria-label="Session connection and attendee metrics"
        className="fixed right-5 bottom-5 z-40 flex items-center gap-2.5 rounded-xl border border-border bg-card/90 px-3 py-2 text-card-foreground shadow-2xl backdrop-blur-md select-none"
      >
        <img
          src={qrSrc}
          alt="Audience Join QR code"
          className="hud-qr h-10 w-10 rounded-md bg-white p-0.5 object-contain"
        />
        <div className="flex flex-col">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Join live at
          </span>
          <a
            href={`/audience/${encodeURIComponent(session.id)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="font-mono text-xs font-bold text-primary hover:underline"
          >
            /audience/{session.id}
          </a>
        </div>
        <div
          aria-live="polite"
          title="Active attendees"
          className="flex items-center gap-1 border-l border-border pl-2.5 text-xs font-semibold tabular-nums"
        >
          <Users className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
          <span id="attendee-count">{attendeeCount}</span>
        </div>
        <Button
          type="button"
          id="btn-toggle-qa"
          variant="outline"
          size="xs"
          aria-label="Toggle audience Q&A"
          onClick={() => setQaOpen((prev) => !prev)}
        >
          <MessageSquare className="h-3 w-3 text-primary" aria-hidden="true" />
          <span id="qa-count" className="tabular-nums">
            {pendingQuestions.length}
          </span>
        </Button>
        <ThemeToggle className="h-7 w-7" />
      </aside>

      <dialog
        id="poll-overlay"
        open={pollOpen}
        aria-modal="true"
        aria-labelledby="poll-modal-title"
        hidden={!pollOpen}
        className="fixed inset-0 z-60 m-0 grid h-full w-full max-w-none max-h-none place-items-center border-0 bg-black/75 p-6 backdrop-blur-xs"
      >
        <div className="w-full max-w-xl rounded-2xl border border-border bg-card p-6 text-card-foreground shadow-2xl">
          <div className="mb-4 flex items-center justify-between gap-2">
            <h2 id="poll-modal-title" className="text-lg font-bold tracking-tight">
              {activePollSummary?.question || 'Live Poll Results'}
            </h2>
            <Button
              type="button"
              id="btn-close-poll"
              variant="ghost"
              size="icon"
              aria-label="Close poll results"
              onClick={() => setPollOpen(false)}
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>

          <div
            id="poll-avg-callout"
            hidden={
              !(
                activePollSummary?.type === 'rating' &&
                typeof activePollSummary.averageRating === 'number'
              )
            }
            className="mb-3 rounded-lg border border-primary/35 bg-primary/12 px-3 py-2 text-sm font-bold text-primary"
          >
            {activePollSummary?.type === 'rating' &&
            typeof activePollSummary.averageRating === 'number'
              ? `Average Rating: ★ ${activePollSummary.averageRating} / ${activePollSummary.ratingScale?.max ?? ((activePollSummary.options?.length ?? 0) || 5)}`
              : ''}
          </div>

          <ul id="poll-modal-options" className="grid gap-3">
            {(activePollSummary?.options ?? []).map((opt) => {
              const count = activePollSummary?.countsByOptionId[opt.id] ?? 0;
              const pct =
                totalPollVotes > 0 ? Math.round((count / Math.max(1, totalPollVotes)) * 100) : 0;
              return (
                <li key={opt.id} className="grid gap-1">
                  <div className="flex justify-between text-xs font-semibold">
                    <span>{opt.label || opt.id}</span>
                    <span className="tabular-nums text-muted-foreground">
                      {count} ({pct}%)
                    </span>
                  </div>
                  <div className="h-2.5 overflow-hidden rounded-full bg-secondary">
                    <div
                      className="h-full rounded-full bg-primary transition-all duration-300"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </li>
              );
            })}
          </ul>

          <footer
            id="poll-modal-footer"
            className="mt-4 text-right text-xs text-muted-foreground tabular-nums"
          >
            Total Responses: {totalPollVotes}
          </footer>
        </div>
      </dialog>

      <dialog
        id="qa-overlay"
        open={qaOpen}
        aria-modal="true"
        aria-labelledby="qa-modal-title"
        hidden={!qaOpen}
        className="fixed inset-0 z-60 m-0 grid h-full w-full max-w-none max-h-none place-items-center border-0 bg-black/75 p-6 backdrop-blur-xs"
      >
        <div className="w-full max-w-xl rounded-2xl border border-border bg-card p-6 text-card-foreground shadow-2xl">
          <div className="mb-4 flex items-center justify-between gap-2">
            <h2 id="qa-modal-title" className="text-lg font-bold tracking-tight">
              Audience Q&amp;A
            </h2>
            <Button
              type="button"
              id="btn-close-qa"
              variant="ghost"
              size="icon"
              aria-label="Close Q&A"
              onClick={() => setQaOpen(false)}
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
          <ul id="qa-modal-list" className="grid gap-2">
            {pendingQuestions.length === 0 ? (
              <li className="text-xs text-muted-foreground">No audience questions yet.</li>
            ) : (
              pendingQuestions.slice(0, 8).map((q) => (
                <li
                  key={q.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-border bg-secondary/40 px-3.5 py-2.5"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold wrap-anywhere">{q.content}</p>
                    <span className="text-xs text-muted-foreground">
                      {q.participantName || 'Anonymous'} &middot; {q.status}
                    </span>
                  </div>
                  <Badge variant="default" className="shrink-0 text-xs">
                    ▲ {q.upvotes || 0}
                  </Badge>
                </li>
              ))
            )}
          </ul>
        </div>
      </dialog>
    </div>
  );
}

export function ProjectorFallbackPage({ sessionId }: { sessionId: string }) {
  const [view, setView] = useState<AudienceSafeSessionView | null>(null);

  useEffect(() => {
    const safeSessionId = sanitizeIdentifier(sessionId);
    if (!safeSessionId) return;
    let closed = false;
    let ws: WebSocket | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const loadState = async () => {
      try {
        const res = await fetch(`/api/v1/sessions/${encodeURIComponent(safeSessionId)}`);
        if (!res.ok) return;
        const data = (await res.json()) as AudienceSafeSessionView;
        if (!closed) setView(data);
      } catch {
        // Ignore transient offline error
      }
    };

    const connect = () => {
      if (closed) return;
      ws = new WebSocket(
        buildSameOriginWsUrl(`/api/v1/sessions/${encodeURIComponent(safeSessionId)}/ws`),
      );
      ws.addEventListener('message', () => void loadState());
      ws.addEventListener('close', () => {
        if (!closed) retryTimer = setTimeout(connect, 1500);
      });
    };

    void loadState();
    connect();
    const poll = setInterval(() => void loadState(), 3500);
    return () => {
      closed = true;
      if (retryTimer) clearTimeout(retryTimer);
      clearInterval(poll);
      ws?.close();
    };
  }, [sessionId]);

  const currentSlide: SlideMetadata | null =
    view?.slides.find((s) => s.id === view.session.currentSlideId) ?? null;
  const qaQuestions = [...(view?.questions ?? [])]
    .filter((q) => q.status !== 'dismissed')
    .sort((a, b) => b.upvotes - a.upvotes);

  return (
    <div className="relative grid min-h-dvh place-items-center bg-background p-4 text-foreground">
      <div className="fixed top-3 right-3 z-20">
        <ThemeToggle />
      </div>
      <main
        id="projector-root"
        className="grid min-h-[calc(100dvh-2rem)] w-[min(1200px,calc(100vw-2rem))] place-items-center rounded-2xl border border-border bg-card p-8 shadow-xl"
      >
        {!view ? (
          <p className="text-sm text-muted-foreground">Loading projector view...</p>
        ) : currentSlide?.isQaSlide ? (
          <section className="projector-qa-slide w-full">
            <h2 className="text-center">{currentSlide.title || 'Live Q&A'}</h2>
            {qaQuestions.length === 0 ? (
              <p className="text-center text-sm text-muted-foreground">
                No questions submitted yet.
              </p>
            ) : (
              <ul className="projector-questions-list">
                {qaQuestions.map((q) => (
                  <li key={q.id} className="projector-question-item">
                    <span className="font-bold text-primary tabular-nums">{q.upvotes} votes</span>
                    <span className="text-lg font-medium wrap-anywhere">{q.content}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : (
          <section className="projector-slide-content">
            <div>
              <h1>{currentSlide?.title || 'Live Session'}</h1>
              <p className="text-sm text-muted-foreground">
                {currentSlide ? `Slide ${currentSlide.order + 1}` : view.session.status}
              </p>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
