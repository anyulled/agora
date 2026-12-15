// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgoraApp } from '../app';
import { ThemeProvider, useTheme } from '../components/theme/theme-provider';
import { ThemeToggle } from '../components/theme/theme-toggle';
import { compactSlideCoordinates } from '../lib/deck-preview';
import { normalizeAdminToken } from '../lib/utils';
import { installAgoraRevealRuntime } from '../reveal-plugin/agora-reveal-plugin';
import { normalizeJoinSessionInput } from '../views/landing-page';

class MockWebSocket {
  public static readonly OPEN = 1;
  public readyState = 1;
  private listeners = new Map<string, Array<(ev: MessageEvent | Event) => void>>();

  public addEventListener(type: string, cb: (ev: MessageEvent | Event) => void): void {
    const cur = this.listeners.get(type) ?? [];
    cur.push(cb);
    this.listeners.set(type, cur);
  }

  public send(): void {}
  public close(): void {}
}

function ThemeHarness() {
  const { theme, resolvedTheme, setTheme } = useTheme();
  return (
    <div>
      <span data-testid="theme-pref">{theme}</span>
      <span data-testid="theme-resolved">{resolvedTheme}</span>
      <button type="button" onClick={() => setTheme('dark')}>
        Set Dark
      </button>
      <button type="button" onClick={() => setTheme('light')}>
        Set Light
      </button>
      <button type="button" onClick={() => setTheme('system')}>
        Set System
      </button>
      <ThemeToggle />
    </div>
  );
}

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    removeItem: (key: string) => {
      map.delete(key);
    },
    setItem: (key: string, value: string) => {
      map.set(key, String(value));
    },
  };
}

describe('@agora/web React + shadcn/ui views and theme engine', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: createMemoryStorage(),
    });
    Object.defineProperty(window, 'sessionStorage', {
      configurable: true,
      value: createMemoryStorage(),
    });
    document.documentElement.className = '';
    vi.stubGlobal('WebSocket', MockWebSocket);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('switches between system, dark, and light themes and persists preference', async () => {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: query.includes('dark'),
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    });

    render(
      <ThemeProvider defaultTheme="system">
        <ThemeHarness />
      </ThemeProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('theme-pref').textContent).toBe('system');
      expect(screen.getByTestId('theme-resolved').textContent).toBe('dark');
      expect(document.documentElement.classList.contains('dark')).toBe(true);
    });

    fireEvent.click(screen.getByText('Set Light'));
    expect(screen.getByTestId('theme-pref').textContent).toBe('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(window.localStorage.getItem('agora-theme')).toBe('light');

    fireEvent.click(screen.getByText('Set Dark'));
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(window.localStorage.getItem('agora-theme')).toBe('dark');
  });

  it('normalizes join session URLs/codes and handles Landing interactive demos', () => {
    expect(normalizeJoinSessionInput('  sess-42  ')).toBe('sess-42');
    expect(normalizeJoinSessionInput('https://agora-room.dev/audience/session-99?foo=1')).toBe(
      'session-99',
    );
    expect(normalizeJoinSessionInput('/audience/room-abc/')).toBe('room-abc');
    expect(normalizeAdminToken('  Bearer my-secret  ')).toBe('my-secret');

    render(<AgoraApp bootstrap={{ page: 'landing', adminLoginHref: '/admin' }} />);

    // Sample poll voting
    const liveDemoBtn = screen.getByRole('button', { name: /Live demo/i });
    fireEvent.click(liveDemoBtn);
    expect(liveDemoBtn.getAttribute('aria-pressed')).toBe('true');
    expect(document.getElementById('poll-status')?.textContent).toContain('Your vote: Live demo');

    // Demo reaction tally
    const thumbsBtn = screen.getByRole('button', { name: /Thumbs up/i });
    fireEvent.click(thumbsBtn);
    expect(document.getElementById('reaction-status')?.textContent).toContain(
      'Total for this reaction: 1',
    );

    // Demo Q&A post + upvote toggle
    const qInput = document.getElementById('demo-question') as HTMLInputElement;
    fireEvent.change(qInput, { target: { value: 'How fast is Vite HMR?' } });
    fireEvent.submit(document.getElementById('qa-demo-form')!);
    expect(screen.getByText('How fast is Vite HMR?')).toBeDefined();

    const upvoteButtons = screen.getAllByRole('button', { name: /Upvote/i });
    fireEvent.click(upvoteButtons[0]!);
    expect(upvoteButtons[0]?.getAttribute('aria-pressed')).toBe('true');
  });

  it('joins Audience session, persists tokens, and renders rating polls, word clouds, and Solo mode', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/join')) {
        return new Response(
          JSON.stringify({
            id: 'p-1',
            sessionId: 'sess-live-1',
            token: 'ptok-xyz',
            joinedAt: new Date().toISOString(),
          }),
          { status: 201 },
        );
      }
      return new Response(
        JSON.stringify({
          session: {
            id: 'sess-live-1',
            presentationId: 'pres-1',
            presentationRevision: 'rev-1',
            status: 'live',
            currentSlideId: 's2',
            revealedSlideIds: ['s1', 's2'],
            pdfDownloadUnlocked: true,
          },
          slides: [
            {
              id: 's1',
              presentationId: 'pres-1',
              title: 'Intro Slide',
              horizontalIndex: 0,
              verticalIndex: 0,
              order: 0,
            },
            {
              id: 's2',
              presentationId: 'pres-1',
              title: 'Architecture Rating',
              horizontalIndex: 1,
              verticalIndex: 0,
              order: 1,
            },
          ],
          availablePngSlideIds: ['s2'],
          pdfAvailable: true,
          questions: [],
          activePolls: [
            {
              pollId: 'poll-rate-1',
              sessionId: 'sess-live-1',
              slideId: 's2',
              question: 'Rate clarity',
              type: 'rating',
              status: 'open',
              options: [
                { id: '1', label: '1' },
                { id: '2', label: '2' },
                { id: '3', label: '3' },
              ],
              ratingScale: { min: 1, max: 3, minLabel: 'Low', maxLabel: 'High' },
              countsByOptionId: { '1': 0, '2': 0, '3': 1 },
              totalResponses: 1,
              resultsRevealed: true,
              averageRating: 3,
            },
          ],
          activeWordClouds: [
            {
              promptId: 'wc-1',
              sessionId: 'sess-live-1',
              slideId: 's2',
              prompt: 'One word summary',
              status: 'open',
              totalSubmissions: 2,
              terms: [{ term: 'edge', count: 2 }],
            },
          ],
          reactionSummary: {},
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AgoraApp bootstrap={{ page: 'audience', sessionId: 'sess-live-1' }} />);

    const nameInput = document.getElementById('attendee-name') as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: 'Ada' } });
    fireEvent.submit(document.getElementById('attendee-join-form')!);

    await waitFor(() => {
      expect(window.localStorage.getItem('agora-attendee-name')).toBe('Ada');
      expect(window.sessionStorage.getItem('agora-participant-token-sess-live-1')).toBe('ptok-xyz');
      expect(document.getElementById('current-slide-title')?.textContent).toBe(
        'Architecture Rating',
      );
    });

    expect(screen.getByText('Rate clarity')).toBeDefined();
    expect(screen.getByText('One word summary')).toBeDefined();
    expect(screen.getByText('Full Deck PDF')).toBeDefined();

    // Switch to Solo mode and step back to revealed slide s1
    fireEvent.click(screen.getByRole('button', { name: /Browse revealed/i }));
    fireEvent.click(screen.getByRole('button', { name: /Previous/i }));
    expect(document.getElementById('current-slide-title')?.textContent).toBe('Intro Slide');
  });

  it('compacts 2D Studio coordinates and handles Q/J/Escape shortcuts on ProjectorStage', async () => {
    const compacted = compactSlideCoordinates(
      [
        {
          id: 'a',
          title: 'A',
          horizontalIndex: 0,
          verticalIndex: 0,
          format: 'markdown',
          content: '',
        },
        {
          id: 'b',
          title: 'B',
          horizontalIndex: 5,
          verticalIndex: 3,
          format: 'markdown',
          content: '',
        },
      ],
      'b',
    );
    expect(compacted.slides[1]?.horizontalIndex).toBe(1);
    expect(compacted.slides[1]?.verticalIndex).toBe(0);
    expect(compacted.selectedIndex).toBe(1);

    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              session: {
                id: 'sess-stage',
                presentationId: 'pres-stage',
                presentationRevision: 'rev-1',
                status: 'live',
                currentSlideId: 's1',
                revealedSlideIds: ['s1'],
                pdfDownloadUnlocked: false,
              },
              slides: [],
              availablePngSlideIds: [],
              pdfAvailable: false,
              questions: [],
              activePolls: [],
              activeWordClouds: [],
            }),
            { status: 200 },
          ),
      ),
    );

    render(
      <AgoraApp
        bootstrap={{
          page: 'projector-stage',
          session: {
            id: 'sess-stage',
            presentationId: 'pres-stage',
            presentationRevision: 'rev-1',
            status: 'live',
            currentSlideId: 's1',
            revealedSlideIds: ['s1'],
            pdfDownloadUnlocked: false,
          },
          presentation: {
            id: 'pres-stage',
            title: 'Keynote',
            revision: 'rev-1',
            status: 'published',
            endingSlideId: 's1',
            branding: { colors: {} },
          },
          token: 'tok-pres-1',
          hasDeck: true,
        }}
      />,
    );

    const qaPanel = document.getElementById('qa-panel')!;
    const joinPanel = document.getElementById('join-panel')!;
    expect(qaPanel.hidden).toBe(true);
    expect(joinPanel.hidden).toBe(true);

    fireEvent.keyDown(window, { key: 'q' });
    expect(qaPanel.hidden).toBe(false);

    fireEvent.keyDown(window, { key: 'j' });
    expect(qaPanel.hidden).toBe(true);
    expect(joinPanel.hidden).toBe(false);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(joinPanel.hidden).toBe(true);

    // Verify Vite Reveal plugin installer attaches RevealAudience & AgoraRevealSync
    const fakeGlobal: Record<string, unknown> = {};
    installAgoraRevealRuntime(fakeGlobal as Parameters<typeof installAgoraRevealRuntime>[0]);
    expect(fakeGlobal.RevealAudience).toBeDefined();
    expect(fakeGlobal.AgoraRevealSync).toBeDefined();
  });
});
