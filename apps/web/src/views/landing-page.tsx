import {
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Coffee,
  Download,
  Heart,
  HelpCircle,
  Layers,
  MessageSquarePlus,
  Presentation,
  Radio,
  ThumbsUp,
} from 'lucide-react';
import { type FormEvent, useRef, useState } from 'react';
import { ThemeToggle } from '../components/theme/theme-toggle';
import { cn } from '../lib/utils';
import '../styles/landing.css';

interface SamplePollOption {
  id: string;
  label: string;
  baseVotes: number;
}

interface DemoQuestion {
  id: string;
  text: string;
  baseVotes: number;
  upvoted: boolean;
}

interface MatrixSlide {
  coord: string;
  h: number;
  v: number;
  title: string;
  role: string;
  audienceLine: string;
  previewKind: 'thesis' | 'diagram' | 'poll' | 'cloud' | 'qa' | 'pdf';
}

const SAMPLE_POLL_OPTIONS: readonly SamplePollOption[] = [
  { id: 'live-demo', label: 'Live demo', baseVotes: 17 },
  { id: 'open-qa', label: 'Open Q&A', baseVotes: 8 },
];

const DEMO_REACTIONS = [
  { label: 'Thumbs up', Icon: ThumbsUp },
  { label: 'Thinking', Icon: HelpCircle },
  { label: 'Love', Icon: Heart },
  { label: 'Sleepy', Icon: Coffee },
] as const;

const HERO_SLIDES = [
  {
    id: 'arch',
    tab: '01 Architecture',
    coord: '01 / 03',
    title: 'Edge room sync under 40ms',
    caption: 'Every phone stays locked to the projector through Durable Objects.',
  },
  {
    id: 'poll',
    tab: '02 Live Poll',
    coord: '02 / 03',
    title: 'Instant room pulse on stage',
    caption: 'Open a vote on your slide and reveal results inline.',
  },
  {
    id: 'qa',
    tab: '03 Ranked Q&A',
    coord: '03 / 03',
    title: 'Questions pinned with their slide',
    caption: 'Highlight any audience question without leaving the Q&A slide.',
  },
] as const;

const MATRIX_COLUMNS: readonly (readonly MatrixSlide[])[] = [
  [
    {
      coord: '0/0',
      h: 0,
      v: 0,
      title: 'Opening thesis',
      role: 'Title slide',
      audienceLine: 'Phone shows slide title + Follow mode indicator.',
      previewKind: 'thesis',
    },
    {
      coord: '0/1',
      h: 0,
      v: 1,
      title: 'Edge architecture',
      role: 'Vertical sub-slide',
      audienceLine: 'Unlocked in Solo mode once the presenter steps down.',
      previewKind: 'diagram',
    },
  ],
  [
    {
      coord: '1/0',
      h: 1,
      v: 0,
      title: 'Architecture poll',
      role: 'Poll interaction',
      audienceLine: 'Vote buttons open immediately on every attendee phone.',
      previewKind: 'poll',
    },
    {
      coord: '1/1',
      h: 1,
      v: 1,
      title: 'Word cloud prompt',
      role: 'Term stream',
      audienceLine: 'Normalized terms aggregate live on the projector board.',
      previewKind: 'cloud',
    },
  ],
  [
    {
      coord: '2/0',
      h: 2,
      v: 0,
      title: 'Ranked Q&A stage',
      role: 'Q&A detail view',
      audienceLine: 'Projector stays on Q&A while showing referenced slide PNG.',
      previewKind: 'qa',
    },
    {
      coord: '2/1',
      h: 2,
      v: 1,
      title: 'Closing & PDF unlock',
      role: 'Ending slide',
      audienceLine: 'Reaching this slide unlocks the full deck PDF download.',
      previewKind: 'pdf',
    },
  ],
];

const WORKFLOW_CHAPTERS = [
  {
    id: 'prepare',
    title: 'Prepare the deck',
    Icon: Layers,
    items: [
      {
        term: 'Studio and Reveal.js',
        detail:
          'Create a deck in 2D Studio or import a Reveal.js archive. Edit slides, apply branding, and publish at a clean slug.',
      },
      {
        term: 'Reusable presentations',
        detail:
          'Duplicate slides, branding, and rules into a fresh deck revision with isolated session and audience data.',
      },
      {
        term: 'Slide-level interactions',
        detail:
          'Author Q&A slides, word clouds, and single-choice, multi-choice, binary, or rating-scale polls.',
      },
    ],
  },
  {
    id: 'present',
    title: 'Present in the room',
    Icon: Presentation,
    items: [
      {
        term: 'Live sessions and projector',
        detail:
          'Launch from Admin, share a join link or QR code, and drive the room with native Reveal.js keyboard navigation.',
      },
      {
        term: 'Moderated questions on stage',
        detail:
          'Open ranked Q&A, highlight a question on screen with its referenced slide PNG, and mark answered or dismiss.',
      },
      {
        term: 'Results, branching & resilience',
        detail:
          'Reveal poll bars inline, render live word clouds, confirm adaptive jumps, and survive network drops offline.',
      },
    ],
  },
  {
    id: 'participate',
    title: 'Participate from any seat',
    Icon: Radio,
    items: [
      {
        term: 'Follow and Solo modes',
        detail:
          'Follow the speaker’s live slide title and position, or switch to Solo to revisit revealed slides at your own pace.',
      },
      {
        term: 'Questions and upvotes',
        detail:
          'Submit slide-scoped questions and upvote the ones you most want the speaker to address.',
      },
      {
        term: 'Reactions, polls, and word clouds',
        detail:
          'Send instant feedback, vote when polls open, or contribute normalized terms to live word clouds.',
      },
    ],
  },
  {
    id: 'download',
    title: 'Download after the talk',
    Icon: Download,
    items: [
      {
        term: 'Individual slide images',
        detail:
          'Browser-captured PNGs unlock per slide only after the presenter reveals them in the live session.',
      },
      {
        term: 'Full presentation PDF',
        detail:
          'Reaching the designated ending slide permanently unlocks the full deck PDF download, including skipped slides.',
      },
      {
        term: 'Explicit completion & R2 gating',
        detail:
          'The presenter closes the session explicitly, and Cloudflare R2 assets are gated per session policy.',
      },
    ],
  },
] as const;

export function normalizeJoinSessionInput(raw: string): string {
  let value = raw.trim();
  if (!value) return '';
  try {
    if (value.startsWith('http://') || value.startsWith('https://')) {
      const parsed = new URL(value);
      const segments = parsed.pathname.split('/').filter(Boolean);
      const audienceIdx = segments.indexOf('audience');
      if (audienceIdx !== -1 && segments[audienceIdx + 1]) {
        value = segments[audienceIdx + 1]!;
      } else if (segments.length > 0) {
        value = segments.at(-1)!;
      }
    }
  } catch {
    // Ignore malformed URL input and treat as raw code
  }
  let normalized = value.replace(/^\/?audience\//, '').replace(/^\/+/, '');
  while (normalized.endsWith('/')) {
    normalized = normalized.slice(0, -1);
  }
  return normalized;
}

export function LandingPage({ adminLoginHref }: { adminLoginHref: string }) {
  const [joinInput, setJoinInput] = useState('');
  const [joinError, setJoinError] = useState('');
  const [selectedPollId, setSelectedPollId] = useState<string | null>(null);
  const [pollStatus, setPollStatus] = useState('Pick an option to vote.');

  const [reactionCounts, setReactionCounts] = useState<Record<string, number>>({});
  const [reactionStatus, setReactionStatus] = useState('');

  const [demoQuestionInput, setDemoQuestionInput] = useState('');
  const [qaStatus, setQaStatus] = useState('');
  const [demoQuestions, setDemoQuestions] = useState<DemoQuestion[]>([
    {
      id: 'q-seed-1',
      text: 'Can I revisit slides during a talk?',
      baseVotes: 3,
      upvoted: false,
    },
  ]);

  const [activeHeroSlide, setActiveHeroSlide] =
    useState<(typeof HERO_SLIDES)[number]['id']>('arch');
  const [activeSlideCoord, setActiveSlideCoord] = useState('1/0');
  const demoInputRef = useRef<HTMLInputElement>(null);

  const basePollTotal = SAMPLE_POLL_OPTIONS.reduce((acc, opt) => acc + opt.baseVotes, 0);
  const pollTotal = basePollTotal + (selectedPollId ? 1 : 0);

  const heroSlide = HERO_SLIDES.find((s) => s.id === activeHeroSlide) ?? HERO_SLIDES[0];
  const activeSlide =
    MATRIX_COLUMNS.flat().find((s) => s.coord === activeSlideCoord) ?? MATRIX_COLUMNS[1]![0]!;

  const handleJoinSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const normalized = normalizeJoinSessionInput(joinInput);
    if (!normalized) {
      setJoinError('Please enter a valid session code.');
      return;
    }
    setJoinError('');
    window.location.href = `/audience/${encodeURIComponent(normalized)}`;
  };

  const handleSampleVote = (option: SamplePollOption) => {
    setSelectedPollId(option.id);
    setPollStatus(`Your vote: ${option.label}. You can change it.`);
  };

  const handleReaction = (label: string) => {
    setReactionCounts((prev) => {
      const nextTotal = (prev[label] ?? 0) + 1;
      setReactionStatus(`${label} sent. Total for this reaction: ${nextTotal}.`);
      return { ...prev, [label]: nextTotal };
    });
  };

  const handlePostDemoQuestion = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = demoQuestionInput.trim();
    if (!trimmed) {
      demoInputRef.current?.setCustomValidity('Enter a question to post.');
      demoInputRef.current?.reportValidity();
      return;
    }
    demoInputRef.current?.setCustomValidity('');
    setDemoQuestions((prev) => [
      {
        id: `q-${Date.now()}`,
        text: trimmed,
        baseVotes: 0,
        upvoted: false,
      },
      ...prev,
    ]);
    setDemoQuestionInput('');
    setQaStatus('Your question appeared in the demo.');
    demoInputRef.current?.focus();
  };

  const handleToggleDemoUpvote = (id: string) => {
    setDemoQuestions((prev) =>
      prev.map((q) => {
        if (q.id !== id) return q;
        const nextUpvoted = !q.upvoted;
        const total = q.baseVotes + (nextUpvoted ? 1 : 0);
        setQaStatus(`Upvote ${nextUpvoted ? 'added' : 'removed'}. Total upvotes: ${total}.`);
        return { ...q, upvoted: nextUpvoted };
      }),
    );
  };

  return (
    <div className="agora-landing min-h-dvh flex flex-col">
      <a href="#main" className="wf-skip">
        Skip to content
      </a>

      <header className="wf-header">
        <div className="wf-container wf-header__inner">
          <div className="wf-brand">
            <img
              src="/assets/agora-logo.svg"
              width={112}
              height={32}
              alt="Agora"
              className="wf-brand__logo"
            />
            <span className="wf-brand__tag hidden sm:inline-flex">
              <span className="wf-live-dot" aria-hidden="true" />
              <span>Edge Live Rooms</span>
            </span>
          </div>
          <nav aria-label="Main" className="wf-nav">
            <a href="#features" className="wf-nav__link">
              Features
            </a>
            <ThemeToggle />
            <a className="wf-btn wf-btn--sm" href={adminLoginHref}>
              Admin login
            </a>
          </nav>
        </div>
      </header>

      <main id="main" tabIndex={-1} className="flex-1">
        <section aria-labelledby="hero-title" className="wf-hero">
          <div className="wf-container wf-hero__grid">
            <div className="wf-hero__copy">
              <h1 id="hero-title">Give the room a voice.</h1>
              <p className="lead">Ask questions, send reactions, and vote from your phone live.</p>

              <div className="wf-join-box">
                <h2 id="join-heading" className="wf-join-box__title">
                  Join a Live Session
                </h2>
                <p id="join-hint" className="wf-join-box__hint">
                  Scan the projector QR code or enter a code. No account needed.
                </p>
                <form id="join-form" onSubmit={handleJoinSubmit}>
                  <label htmlFor="session-code-input" className="wf-join-box__label">
                    Session code or join link
                  </label>
                  <div className="wf-join-box__row">
                    <input
                      id="session-code-input"
                      name="sessionCode"
                      value={joinInput}
                      onChange={(e) => {
                        setJoinInput(e.target.value);
                        if (joinError) setJoinError('');
                      }}
                      placeholder="e.g. session-1234"
                      required
                      autoComplete="off"
                      spellCheck={false}
                      aria-describedby="join-hint join-error"
                      className="wf-input"
                    />
                    <button type="submit" id="btn-join-session" className="wf-btn wf-btn--primary">
                      <span>Join session</span>
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </form>
                <p id="join-error" role="alert" hidden={!joinError} className="wf-error">
                  {joinError}
                </p>
              </div>
            </div>

            <div className="wf-hero__board">
              <div
                id="sample-poll"
                tabIndex={-1}
                className="wf-plate"
                data-slot="hero"
                data-kind="product"
                data-alt="Agora live presentation stage with sample slide and interactive poll"
              >
                <div className="wf-plate__bar">
                  <div className="wf-stage-tabs" role="tablist" aria-label="Sample deck slides">
                    {HERO_SLIDES.map((s, idx) => {
                      const isSelected = s.id === heroSlide.id;
                      return (
                        <button
                          key={s.id}
                          id={`hero-tab-${s.id}`}
                          type="button"
                          role="tab"
                          aria-selected={isSelected}
                          aria-controls="hero-slide-panel"
                          tabIndex={isSelected ? 0 : -1}
                          onClick={() => setActiveHeroSlide(s.id)}
                          onKeyDown={(e) => {
                            let nextIdx = idx;
                            if (e.key === 'ArrowRight') nextIdx = (idx + 1) % HERO_SLIDES.length;
                            else if (e.key === 'ArrowLeft')
                              nextIdx = (idx - 1 + HERO_SLIDES.length) % HERO_SLIDES.length;
                            else if (e.key === 'Home') nextIdx = 0;
                            else if (e.key === 'End') nextIdx = HERO_SLIDES.length - 1;
                            else return;
                            e.preventDefault();
                            const nextSlide = HERO_SLIDES[nextIdx]!;
                            setActiveHeroSlide(nextSlide.id);
                            document.getElementById(`hero-tab-${nextSlide.id}`)?.focus();
                          }}
                          className="wf-stage-tab"
                        >
                          {s.tab}
                        </button>
                      );
                    })}
                  </div>
                  <span className="wf-plate__badge num">{pollTotal} votes</span>
                </div>

                <div className="wf-plate__body">
                  <div
                    id="hero-slide-panel"
                    role="tabpanel"
                    aria-labelledby={`hero-tab-${heroSlide.id}`}
                    className="wf-slide-canvas"
                  >
                    <div className="wf-slide-canvas__head">
                      <span className="wf-slide-canvas__coord num">{heroSlide.coord}</span>
                      <span className="wf-teal-pill">
                        <span className="wf-live-dot" aria-hidden="true" />
                        <span>Synced to projector</span>
                      </span>
                    </div>
                    <div aria-live="polite">
                      <div className="wf-slide-canvas__title">{heroSlide.title}</div>
                      <p className="wf-plate__muted mt-1">{heroSlide.caption}</p>
                    </div>

                    <svg
                      viewBox="0 0 560 96"
                      className="wf-slide-diagram"
                      role="img"
                      aria-label="Diagram showing audience phone syncing through Cloudflare Edge to projector"
                    >
                      <rect
                        x="4"
                        y="16"
                        width="148"
                        height="64"
                        rx="8"
                        fill="var(--color-plate)"
                        stroke="var(--color-coral)"
                        strokeWidth="2"
                      />
                      <text
                        x="78"
                        y="44"
                        textAnchor="middle"
                        fill="var(--color-plate-ink)"
                        fontSize="13"
                        fontWeight="700"
                      >
                        Audience Phone
                      </text>
                      <text
                        x="78"
                        y="64"
                        textAnchor="middle"
                        fill="var(--color-coral)"
                        fontSize="11"
                      >
                        Follow / Solo
                      </text>

                      <line
                        x1="154"
                        y1="48"
                        x2="202"
                        y2="48"
                        stroke="var(--color-accent-2)"
                        strokeWidth="2"
                      />
                      <rect
                        x="204"
                        y="16"
                        width="152"
                        height="64"
                        rx="8"
                        fill="var(--color-accent)"
                      />
                      <text
                        x="280"
                        y="44"
                        textAnchor="middle"
                        fill="var(--color-accent-ink)"
                        fontSize="13"
                        fontWeight="700"
                      >
                        Durable Object
                      </text>
                      <text
                        x="280"
                        y="64"
                        textAnchor="middle"
                        fill="var(--color-accent-2)"
                        fontSize="11"
                      >
                        WebSocket Room
                      </text>

                      <line
                        x1="358"
                        y1="48"
                        x2="406"
                        y2="48"
                        stroke="var(--color-accent-2)"
                        strokeWidth="2"
                      />
                      <rect
                        x="408"
                        y="16"
                        width="148"
                        height="64"
                        rx="8"
                        fill="var(--color-plate)"
                        stroke="var(--color-accent-2)"
                        strokeWidth="2"
                      />
                      <text
                        x="482"
                        y="44"
                        textAnchor="middle"
                        fill="var(--color-plate-ink)"
                        fontSize="13"
                        fontWeight="700"
                      >
                        Projector Deck
                      </text>
                      <text
                        x="482"
                        y="64"
                        textAnchor="middle"
                        fill="var(--color-accent-2)"
                        fontSize="11"
                      >
                        Reveal.js 2D
                      </text>
                    </svg>
                  </div>

                  <div>
                    <div className="wf-poll__head">
                      <span className="wf-poll__kicker">
                        <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Live audience poll</span>
                      </span>
                    </div>
                    <strong id="poll-question" className="wf-poll__question">
                      What should we explore next?
                    </strong>
                    <fieldset aria-labelledby="poll-question" className="wf-poll__choices">
                      {SAMPLE_POLL_OPTIONS.map((option) => {
                        const selected = selectedPollId === option.id;
                        const votes = option.baseVotes + (selected ? 1 : 0);
                        const pct = Math.round((votes * 100) / Math.max(1, pollTotal));
                        return (
                          <button
                            key={option.id}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => handleSampleVote(option)}
                            className="wf-poll__choice"
                          >
                            <span className="wf-poll__row">
                              <span>{option.label}</span>
                              <span className="wf-poll__pct num">{pct}%</span>
                            </span>
                            <span aria-hidden="true" className="wf-poll__track">
                              <span
                                className="wf-poll__fill"
                                style={{ transform: `scaleX(${pct / 100})` }}
                              />
                            </span>
                          </button>
                        );
                      })}
                    </fieldset>
                    <output id="poll-status" className="wf-poll__status">
                      {pollStatus}
                    </output>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section
          id="features"
          aria-labelledby="demo-heading"
          className="wf-section wf-section--tinted"
        >
          <div className="wf-container">
            <div className="wf-section__head">
              <div className="wf-section__title-wrap">
                <h2 id="demo-heading">Try it from your seat</h2>
                <p className="lead mt-3">
                  Sample interactions stored locally in this tab until you refresh.
                </p>
              </div>
              <div className="wf-section__aside">
                <a href="#sample-poll" className="wf-btn wf-btn--sm">
                  <span>Try the sample poll</span>
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
                <nav aria-label="Features" className="wf-chapter-nav">
                  {WORKFLOW_CHAPTERS.map((chapter) => (
                    <a key={chapter.id} href={`#${chapter.id}`} className="wf-chapter-link">
                      {chapter.id.charAt(0).toUpperCase() + chapter.id.slice(1)}
                    </a>
                  ))}
                </nav>
              </div>
            </div>

            <div className="wf-demo-grid">
              <div className="wf-demo-panel wf-demo-panel--reactions">
                <div>
                  <h3 id="reaction-heading">Send a reaction</h3>
                  <p className="wf-demo-panel__sub">Show how the current slide is landing.</p>
                </div>
                <div className="wf-reactions-list">
                  {DEMO_REACTIONS.map(({ label, Icon }) => {
                    const count = reactionCounts[label] ?? 0;
                    return (
                      <button
                        key={label}
                        type="button"
                        data-reaction={label}
                        onClick={() => handleReaction(label)}
                        className="wf-reaction-btn"
                      >
                        <span className="wf-reaction-btn__left">
                          <Icon className="h-4 w-4" aria-hidden="true" />
                          <span>{label}</span>
                        </span>
                        <span className="wf-reaction-btn__count num">{count}</span>
                      </button>
                    );
                  })}
                </div>
                <output id="reaction-status" className="wf-demo-panel__sub">
                  {reactionStatus}
                </output>
              </div>

              <div className="wf-demo-panel wf-demo-panel--qa">
                <div>
                  <h3 id="qa-demo-heading">Try Q&amp;A</h3>
                  <p className="wf-demo-panel__sub">
                    Post a question or upvote what matters most to the room.
                  </p>
                </div>
                <form id="qa-demo-form" onSubmit={handlePostDemoQuestion} className="wf-qa-form">
                  <label htmlFor="demo-question" className="wf-join-box__label">
                    Your question
                  </label>
                  <div className="wf-qa-form__row">
                    <input
                      ref={demoInputRef}
                      id="demo-question"
                      name="question"
                      value={demoQuestionInput}
                      onChange={(e) => {
                        e.currentTarget.setCustomValidity('');
                        setDemoQuestionInput(e.target.value);
                      }}
                      required
                      maxLength={200}
                      autoComplete="off"
                      placeholder="Ask something about the talk..."
                      className="wf-input wf-input--sm"
                    />
                    <button type="submit" className="wf-btn wf-btn--sm">
                      <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Post question</span>
                    </button>
                  </div>
                </form>
                <output id="qa-demo-status" className="wf-demo-panel__sub">
                  {qaStatus}
                </output>
                <ul id="demo-questions" aria-label="Demo questions" className="wf-qa-list">
                  {demoQuestions.map((q) => {
                    const votes = q.baseVotes + (q.upvoted ? 1 : 0);
                    return (
                      <li key={q.id} className="wf-qa-item">
                        <span className="question-text min-w-0 flex-1 wrap-anywhere">{q.text}</span>
                        <button
                          type="button"
                          aria-pressed={q.upvoted}
                          onClick={() => handleToggleDemoUpvote(q.id)}
                          className={cn('wf-btn wf-btn--sm', q.upvoted && 'wf-btn--primary')}
                        >
                          <ThumbsUp className="h-3 w-3" aria-hidden="true" />
                          <span>Upvote</span>
                          <span className="upvote-count num">{votes}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </div>
          </div>
        </section>

        <section aria-labelledby="matrix-heading" className="wf-section wf-section--plate">
          <div className="wf-container">
            <div className="wf-section__head">
              <div className="wf-section__title-wrap">
                <h2 id="matrix-heading">2D deck, synced to every seat</h2>
                <p className="lead mt-3">
                  Select any coordinate in the 4-direction Reveal.js stack to preview the slide and
                  companion state.
                </p>
              </div>
            </div>

            <div className="wf-matrix">
              <fieldset className="wf-matrix__grid border-0 p-0 m-0">
                <legend className="visually-hidden">2D slide coordinates</legend>
                {MATRIX_COLUMNS.map((col) => (
                  <div key={col[0]?.coord ?? 'col'} className="wf-matrix__col">
                    {col.map((slide) => {
                      const isSelected = slide.coord === activeSlide.coord;
                      return (
                        <button
                          key={slide.coord}
                          type="button"
                          aria-pressed={isSelected}
                          onClick={() => setActiveSlideCoord(slide.coord)}
                          className="wf-slide-cell"
                        >
                          <div className="wf-slide-thumb" aria-hidden="true">
                            <span className="wf-slide-cell__coord num">{slide.coord}</span>
                            <div className="wf-slide-thumb__bars">
                              <span
                                className="wf-slide-thumb__bar"
                                style={{ width: slide.previewKind === 'poll' ? '78%' : '56%' }}
                              />
                              <span
                                className="wf-slide-thumb__bar"
                                style={{
                                  width: slide.previewKind === 'diagram' ? '92%' : '42%',
                                  opacity: 0.55,
                                }}
                              />
                            </div>
                          </div>
                          <span className="wf-slide-cell__title">{slide.title}</span>
                          <span className="wf-plate__muted">{slide.role}</span>
                        </button>
                      );
                    })}
                  </div>
                ))}
              </fieldset>

              <div className="wf-matrix__inspector">
                <span className="wf-teal-pill">
                  <span className="wf-live-dot" aria-hidden="true" />
                  <span>{activeSlide.role}</span>
                </span>
                <div aria-live="polite" className="grid gap-2">
                  <div className="wf-plate__slide-num num">{activeSlide.coord}</div>
                  <h3>{activeSlide.title}</h3>
                  <p>{activeSlide.audienceLine}</p>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section aria-labelledby="features-heading" className="wf-section">
          <div className="wf-container">
            <div className="wf-section__head">
              <div className="wf-section__title-wrap">
                <h2 id="features-heading">From first slide to follow-up</h2>
              </div>
            </div>

            <div className="wf-rows">
              {WORKFLOW_CHAPTERS.map(({ id, title, Icon, items }) => (
                <article key={id} id={id} className="wf-row">
                  <div className="wf-row__head">
                    <Icon className="wf-row__icon h-5 w-5" aria-hidden="true" />
                    <h3 id={`${id}-heading`}>{title}</h3>
                  </div>
                  <dl className="wf-row__list">
                    {items.map((item) => (
                      <div key={item.term}>
                        <dt className="wf-row__term">{item.term}</dt>
                        <dd className="wf-row__detail">{item.detail}</dd>
                      </div>
                    ))}
                  </dl>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section aria-labelledby="closing-heading" className="wf-close">
          <div className="wf-container wf-close__inner">
            <div>
              <h2 id="closing-heading">Hosting the next talk?</h2>
              <p className="lead mt-2">Prepare your deck and launch a live session from Admin.</p>
            </div>
            <a href={adminLoginHref} className="wf-btn wf-btn--primary">
              <span>Open Admin</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </a>
          </div>
        </section>
      </main>

      <footer className="wf-footer">
        <div className="wf-container">
          <p className="wf-footer__statement">Every seat in the room, in sync.</p>
          <div className="wf-footer__meta">
            <span>Agora</span>
            <a href="#join-heading">Join a session</a>
          </div>
        </div>
      </footer>
    </div>
  );
}
