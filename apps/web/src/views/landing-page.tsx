import {
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Download,
  Layers,
  MessageSquarePlus,
  Presentation,
  Radio,
  Sparkles,
  ThumbsUp,
} from 'lucide-react';
import { type FormEvent, useRef, useState } from 'react';
import { ThemeToggle } from '../components/theme/theme-toggle';
import { Badge } from '../components/ui/badge';
import { Button, buttonVariants } from '../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Input, Label } from '../components/ui/fields';
import { cn } from '../lib/utils';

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

const SAMPLE_POLL_OPTIONS: readonly SamplePollOption[] = [
  { id: 'live-demo', label: 'Live demo', baseVotes: 17 },
  { id: 'open-qa', label: 'Open Q&A', baseVotes: 8 },
];

const DEMO_REACTIONS = [
  { emoji: '👍', label: 'Thumbs up' },
  { emoji: '🤔', label: 'Thinking' },
  { emoji: '❤️', label: 'Love' },
  { emoji: '😴', label: 'Sleepy' },
] as const;

const WORKFLOW_CHAPTERS = [
  {
    id: 'prepare',
    eyebrow: '01 · Prepare',
    title: 'Build the deck',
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
    eyebrow: '02 · Present',
    title: 'Run the room',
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
    eyebrow: '03 · Participate',
    title: 'Make every seat count',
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
          'Send instant emoji feedback, vote when polls open, or contribute normalized terms to live word clouds.',
      },
    ],
  },
  {
    id: 'download',
    eyebrow: '04 · Download',
    title: 'Take the slides with you',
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
  const demoInputRef = useRef<HTMLInputElement>(null);

  const basePollTotal = SAMPLE_POLL_OPTIONS.reduce((acc, opt) => acc + opt.baseVotes, 0);
  const pollTotal = basePollTotal + (selectedPollId ? 1 : 0);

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
    <div className="min-h-dvh flex flex-col bg-background text-foreground">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-90 focus:rounded-md focus:border focus:border-border focus:bg-card focus:px-3 focus:py-1.5 focus:text-xs focus:font-medium"
      >
        Skip to content
      </a>

      <header className="sticky top-0 z-40 border-b border-border bg-background/85 backdrop-blur-md">
        <div className="mx-auto flex h-12 max-w-6xl items-center justify-between gap-3 px-4">
          <div className="flex items-center gap-2.5">
            <img
              src="/assets/agora-logo.svg"
              width={112}
              height={32}
              alt="Agora"
              className="h-6 w-auto dark:invert-0 rounded-xs bg-indigo-950 px-1.5 py-0.5 dark:bg-transparent dark:px-0"
            />
            <Badge variant="outline" className="hidden sm:inline-flex">
              Edge Live Rooms
            </Badge>
          </div>
          <nav aria-label="Main" className="flex items-center gap-2">
            <a
              href="#features"
              className="inline-flex h-8 items-center rounded-md px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            >
              Features
            </a>
            <ThemeToggle />
            <a
              className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}
              href={adminLoginHref}
            >
              Admin login
            </a>
          </nav>
        </div>
      </header>

      <main id="main" tabIndex={-1} className="flex-1">
        <section
          aria-labelledby="hero-title"
          className="mx-auto grid max-w-6xl items-center gap-6 px-4 py-8 lg:grid-cols-[1fr_1.06fr] lg:py-12"
        >
          <div className="flex flex-col gap-4">
            <div className="inline-flex w-fit items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-1 text-[11px] font-medium text-primary shadow-2xs">
              <Sparkles className="h-3 w-3" aria-hidden="true" />
              <span>Interactive presentations</span>
            </div>

            <h1
              id="hero-title"
              className="text-3xl font-extrabold tracking-tight text-balance sm:text-5xl lg:text-[3.35rem] lg:leading-[1.04]"
            >
              Give the room <span className="text-primary">a voice.</span>
            </h1>

            <p className="max-w-lg text-sm text-muted-foreground leading-relaxed sm:text-base">
              Ask questions, send reactions, and vote from your phone while the presenter runs the
              show.
            </p>

            <Card className="max-w-lg">
              <CardHeader className="pb-2">
                <CardTitle id="join-heading" className="text-sm">
                  Join a Live Session
                </CardTitle>
                <CardDescription id="join-hint">
                  You can also scan the QR code on the projector. No account needed.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form id="join-form" onSubmit={handleJoinSubmit} className="flex flex-col gap-2">
                  <Label htmlFor="session-code-input">Session code or join link</Label>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <Input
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
                      className="h-9 flex-1 text-xs"
                    />
                    <Button type="submit" id="btn-join-session" className="h-9 px-4">
                      <span>Join session</span>
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                  </div>
                </form>
                <p
                  id="join-error"
                  role="alert"
                  hidden={!joinError}
                  className="mt-2 text-xs font-medium text-destructive"
                >
                  {joinError}
                </p>
              </CardContent>
            </Card>
          </div>

          <figure className="relative overflow-hidden rounded-xl border border-border bg-zinc-950 p-3 shadow-lg sm:p-4">
            <img
              src="/assets/agora-hero.webp"
              width={1200}
              height={900}
              fetchPriority="high"
              alt="An audience watches a conference speaker while one attendee holds a phone."
              className="aspect-4/3 w-full rounded-lg object-cover opacity-85"
            />
            <figcaption
              id="sample-poll"
              tabIndex={-1}
              className="relative -mt-16 ml-auto w-full max-w-xs rounded-lg border border-border bg-card/95 p-3.5 text-card-foreground shadow-xl backdrop-blur-md"
            >
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-primary">
                  <BarChart3 className="h-3 w-3" aria-hidden="true" />
                  Demo · Live poll
                </span>
                <Badge variant="secondary">{pollTotal} votes</Badge>
              </div>
              <strong id="poll-question" className="block text-xs font-semibold">
                What should we explore next?
              </strong>
              <fieldset
                aria-labelledby="poll-question"
                className="mt-2.5 grid gap-1.5 border-0 p-0"
              >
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
                      className={cn(
                        'poll-choice group relative grid cursor-pointer gap-1 rounded-md border px-2.5 py-1.5 text-left text-xs transition-colors focus-visible:outline-2 focus-visible:outline-ring',
                        selected
                          ? 'border-primary bg-primary/10 text-foreground'
                          : 'border-border bg-background hover:bg-secondary/70',
                      )}
                    >
                      <span className="flex items-center justify-between gap-2 font-medium">
                        <span>{option.label}</span>
                        <span className="poll-percent tabular-nums text-[11px] text-muted-foreground">
                          {pct}%
                        </span>
                      </span>
                      <span
                        aria-hidden="true"
                        className="h-1.5 w-full overflow-hidden rounded-full bg-secondary"
                      >
                        <span
                          className="block h-full rounded-full bg-primary transition-all"
                          style={{ width: `${pct}%` }}
                        />
                      </span>
                    </button>
                  );
                })}
              </fieldset>
              <output
                id="poll-status"
                className="mt-2 block min-h-4 text-[11px] text-muted-foreground"
              >
                {pollStatus}
              </output>
            </figcaption>
          </figure>
        </section>

        <section
          id="features"
          aria-labelledby="features-heading"
          className="border-y border-border bg-secondary/35 py-10"
        >
          <div className="mx-auto max-w-6xl px-4">
            <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-primary">
                  Interactive Showcase
                </p>
                <h2
                  id="features-heading"
                  className="mt-1 text-xl font-bold tracking-tight sm:text-2xl"
                >
                  From first slide to follow-up.
                </h2>
              </div>
              <nav aria-label="Features" className="flex flex-wrap items-center gap-1.5">
                {WORKFLOW_CHAPTERS.map((chapter) => (
                  <a
                    key={chapter.id}
                    href={`#${chapter.id}`}
                    className="inline-flex h-7 items-center rounded-md border border-border bg-card px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                  >
                    {chapter.id.charAt(0).toUpperCase() + chapter.id.slice(1)}
                  </a>
                ))}
              </nav>
            </div>

            <section aria-labelledby="demo-heading" className="mt-6">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 id="demo-heading" className="text-sm font-semibold">
                    Try it from your seat
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    Sample interactions stored locally in this tab until you refresh.
                  </p>
                </div>
                <a
                  href="#sample-poll"
                  className="inline-flex h-7 items-center gap-1 text-xs font-medium text-primary hover:underline"
                >
                  <span>Try the sample poll</span>
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              </div>

              <div className="grid gap-3 md:grid-cols-2">
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle id="reaction-heading">Send a reaction</CardTitle>
                    <CardDescription>Show how the current slide is landing.</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="flex flex-wrap gap-1.5">
                      {DEMO_REACTIONS.map(({ emoji, label }) => {
                        const count = reactionCounts[label] ?? 0;
                        return (
                          <Button
                            key={label}
                            type="button"
                            variant="outline"
                            size="sm"
                            data-reaction={label}
                            onClick={() => handleReaction(label)}
                          >
                            <span aria-hidden="true">{emoji}</span>
                            <span>{label}</span>
                            <Badge variant="secondary" className="reaction-count ml-0.5">
                              {count}
                            </Badge>
                          </Button>
                        );
                      })}
                    </div>
                    <output
                      id="reaction-status"
                      className="mt-2 block min-h-4 text-xs text-muted-foreground"
                    >
                      {reactionStatus}
                    </output>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle id="qa-demo-heading">Try Q&amp;A</CardTitle>
                    <CardDescription>
                      Post a question or upvote what matters most to the room.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <form
                      id="qa-demo-form"
                      onSubmit={handlePostDemoQuestion}
                      className="flex flex-col gap-1.5"
                    >
                      <Label htmlFor="demo-question">Your question</Label>
                      <div className="flex gap-1.5">
                        <Input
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
                        />
                        <Button type="submit" size="sm">
                          <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Post question</span>
                        </Button>
                      </div>
                    </form>
                    <output
                      id="qa-demo-status"
                      className="mt-1.5 block min-h-4 text-xs text-muted-foreground"
                    >
                      {qaStatus}
                    </output>
                    <ul
                      id="demo-questions"
                      aria-label="Demo questions"
                      className="mt-2 grid max-h-44 gap-1.5 overflow-y-auto"
                    >
                      {demoQuestions.map((q) => {
                        const votes = q.baseVotes + (q.upvoted ? 1 : 0);
                        return (
                          <li
                            key={q.id}
                            className="flex items-center justify-between gap-2 rounded-md border border-border bg-background px-2.5 py-1.5 text-xs"
                          >
                            <span className="question-text min-w-0 flex-1 wrap-anywhere">
                              {q.text}
                            </span>
                            <Button
                              type="button"
                              variant={q.upvoted ? 'default' : 'outline'}
                              size="xs"
                              aria-pressed={q.upvoted}
                              onClick={() => handleToggleDemoUpvote(q.id)}
                            >
                              <ThumbsUp className="h-3 w-3" aria-hidden="true" />
                              <span>Upvote</span>
                              <span className="upvote-count tabular-nums">{votes}</span>
                            </Button>
                          </li>
                        );
                      })}
                    </ul>
                  </CardContent>
                </Card>
              </div>
            </section>

            <div className="mt-6 grid gap-3 md:grid-cols-2">
              {WORKFLOW_CHAPTERS.map(({ id, eyebrow, title, Icon, items }) => (
                <Card key={id} id={id} className="scroll-mt-16">
                  <CardHeader className="pb-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-primary">
                        {eyebrow}
                      </span>
                      <Icon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                    </div>
                    <CardTitle id={`${id}-heading`} className="text-base">
                      {title}
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <dl className="divide-y divide-border">
                      {items.map((item) => (
                        <div key={item.term} className="py-2 first:pt-0 last:pb-0">
                          <dt className="text-xs font-semibold text-foreground">{item.term}</dt>
                          <dd className="mt-0.5 text-xs text-muted-foreground leading-relaxed">
                            {item.detail}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </CardContent>
                </Card>
              ))}
            </div>
          </div>
        </section>

        <section
          aria-labelledby="closing-heading"
          className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-8"
        >
          <div>
            <h2 id="closing-heading" className="text-lg font-bold tracking-tight">
              Hosting the next talk?
            </h2>
            <p className="text-xs text-muted-foreground">
              Prepare your deck and launch a live session from Admin.
            </p>
          </div>
          <a
            href={adminLoginHref}
            className={cn(buttonVariants({ variant: 'default', size: 'default' }))}
          >
            <span>Open Admin</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        </section>
      </main>

      <footer className="border-t border-border py-3 text-xs text-muted-foreground">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4">
          <span className="font-medium text-foreground">Agora</span>
          <a href="#join-heading" className="hover:text-foreground hover:underline">
            Join a session
          </a>
        </div>
      </footer>
    </div>
  );
}
