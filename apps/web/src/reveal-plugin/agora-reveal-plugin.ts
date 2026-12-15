interface RevealDeckLike {
  getCurrentSlide?: () => HTMLElement | null;
  getIndices?: (slide?: HTMLElement) => { h?: number; v?: number };
  slide: (h: number, v?: number) => void;
  layout?: () => void;
  on: (event: string, listener: () => void) => void;
  isReady?: () => boolean;
}

interface SlidePollOption {
  id: string;
  label?: string;
  text?: string;
}

interface SlidePollSummary {
  pollId: string;
  slideId: string;
  question: string;
  type: string;
  status: string;
  options?: SlidePollOption[];
  countsByOptionId?: Record<string, number>;
  totalResponses?: number;
  resultsRevealed?: boolean;
  averageRating?: number;
  ratingScale?: { min: number; max: number };
}

interface SlideWordCloud {
  promptId: string;
  slideId: string;
  prompt: string;
  status: string;
  terms?: Array<{ term: string; count: number }>;
}

interface SlideQuestionItem {
  id: string;
  slideId: string;
  content: string;
  status: string;
  upvotes?: number;
  participantName?: string;
}

interface RuntimeSessionSnapshot {
  session?: { currentSlideId?: string | null };
  slides?: Array<{ id: string; horizontalIndex: number; verticalIndex: number }>;
  activePolls?: SlidePollSummary[];
  activeWordClouds?: SlideWordCloud[];
  questions?: SlideQuestionItem[];
}

interface RevealWindowLike {
  Reveal?: RevealDeckLike;
  RevealAudience?: { id: string; init: (deck: RevealDeckLike) => void };
  AgoraRevealSync?: { init: () => void };
}

export function installAgoraRevealRuntime(globalObj: RevealWindowLike): void {
  const SAFE_PARAM_RE = /^[a-zA-Z0-9._-]{1,256}$/;

  function getQueryParam(name: string): string | null {
    const match = new RegExp(`[?&]${name}=([^&]*)`).exec(window.location.search);
    if (!match?.[1]) return null;
    const decoded = decodeURIComponent(match[1].replace(/\+/g, ' ')).trim();
    return SAFE_PARAM_RE.test(decoded) ? decoded : null;
  }

  function getSlideId(slideEl: HTMLElement | null, h: number, v: number): string {
    const fallback = `slide-${h + 1}${v > 0 ? `-${v + 1}` : ''}`;
    if (!slideEl) return fallback;
    const sid = slideEl.getAttribute('data-slide-id') || slideEl.getAttribute('id');
    return sid ? sid.trim() : fallback;
  }

  function escHtml(value: unknown): string {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function injectAgoraSlideStylesOnce(): void {
    if (
      typeof document === 'undefined' ||
      !document.head ||
      document.getElementById('agora-slide-component-styles')
    ) {
      return;
    }
    const style = document.createElement('style');
    style.id = 'agora-slide-component-styles';
    style.textContent = [
      '.agora-slide-poll{background:#09090b;color:#fafafa;border:1px solid #27272a;border-radius:12px;padding:0.9rem 1.15rem;text-align:left;font-size:0.54em;line-height:1.4;box-shadow:0 12px 30px rgba(0,0,0,0.28);overflow-wrap:anywhere;}',
      '.agora-poll-head{display:flex;justify-content:space-between;align-items:center;gap:0.75rem;flex-wrap:wrap;margin-bottom:0.6rem;}',
      '.agora-poll-badge{background:#4f46e5;color:#fff;padding:0.18rem 0.55rem;border-radius:6px;font-size:0.78em;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;}',
      '.agora-avg-pill{background:rgba(245,158,11,0.16);color:#fbbf24;border:1px solid rgba(251,191,36,0.35);padding:0.2rem 0.6rem;border-radius:999px;font-weight:700;margin-bottom:0.6rem;display:inline-block;}',
      '.agora-poll-opts{display:grid;gap:0.4rem;}',
      '.agora-poll-opts.compact{grid-template-columns:repeat(2,minmax(0,1fr));}',
      '.agora-slide-cloud{padding:0.55em 0.75em;line-height:1.25;}',
      '.agora-cloud-terms{display:flex;flex-wrap:wrap;align-items:baseline;gap:0.22em 0.55em;margin-top:0.35em;}',
      '.agora-cloud-terms span{max-width:100%;}',
      '.agora-poll-opt{background:#18181b;border:1px solid #27272a;border-radius:8px;padding:0.42rem 0.65rem;}',
      '.agora-poll-opt-row{display:flex;justify-content:space-between;gap:0.5rem;font-weight:600;margin-bottom:0.22rem;}',
      '.agora-reveal-results{background:#4f46e5;color:#fff;border:1px solid #6366f1;border-radius:6px;padding:0.32em 0.68em;margin:0.55em 0.5em 0 0;font:inherit;cursor:pointer;}',
      '.agora-bar-track{height:7px;background:#27272a;border-radius:999px;overflow:hidden;}',
      '.agora-bar-fill{height:100%;background:linear-gradient(90deg,#6366f1,#38bdf8);border-radius:999px;}',
      '.agora-slide-qa{background:#09090b;color:#fafafa;border:1px solid #27272a;border-radius:12px;padding:0.9rem 1.15rem;text-align:left;font-size:0.52em;max-height:62vh;overflow-y:auto;}',
      '.agora-qa-list{display:grid;gap:0.5rem;margin-top:0.6rem;}',
      '.agora-qa-card{background:#18181b;border:1px solid #27272a;border-radius:8px;padding:0.6rem 0.8rem;}',
      '.agora-qa-meta{display:flex;gap:0.45rem;align-items:center;font-size:0.85em;color:#a1a1aa;margin-bottom:0.25rem;flex-wrap:wrap;}',
      '.agora-qa-votes{background:#4f46e5;color:#fff;padding:0.1rem 0.45rem;border-radius:6px;font-weight:700;}',
      '.agora-qa-status{padding:0.1rem 0.4rem;border-radius:4px;font-weight:700;text-transform:uppercase;font-size:0.82em;background:#eab308;color:#09090b;}',
      '.agora-qa-status.answered{background:#10b981;color:#052e16;}',
      '.agora-qa-status.dismissed{background:#52525b;color:#fafafa;}',
    ].join('');
    document.head.appendChild(style);
  }

  let initialized = false;

  const AgoraRevealPlugin = {
    id: 'audience',
    init(deck: RevealDeckLike): void {
      const sessionId = getQueryParam('sessionId') || getQueryParam('session');
      const token = getQueryParam('token');
      const role = getQueryParam('role') || (token ? 'presenter' : 'projection');
      const stage = role === 'stage';
      const controlsNavigation = role === 'presenter' || stage;
      let stageReady = !stage;
      let stageMoved = false;
      let restoringStage = false;

      if (!sessionId || !SAFE_PARAM_RE.test(sessionId) || initialized) return;
      const safeSessionId = sessionId;
      initialized = true;

      injectAgoraSlideStylesOnce();
      const sessionState: {
        activePolls: SlidePollSummary[];
        activeWordClouds: SlideWordCloud[];
        questions: SlideQuestionItem[];
      } = {
        activePolls: [],
        activeWordClouds: [],
        questions: [],
      };
      let refreshVersion = 0;
      let navigationVersion = 0;

      function renderPollInto(container: HTMLElement, poll: SlidePollSummary): void {
        const typeLabels: Record<string, string> = {
          'single-choice': 'Single Choice',
          single: 'Single Choice',
          'multiple-choice': 'Multiple Choice',
          multiple: 'Multiple Choice',
          binary: 'Yes / No',
          rating: 'Rating Scale',
        };
        const typeLabel = typeLabels[poll.type] || 'Live Poll';
        const total = typeof poll.totalResponses === 'number' ? poll.totalResponses : 0;
        const counts = poll.countsByOptionId || {};
        let avgHtml = '';
        if (
          poll.resultsRevealed &&
          poll.type === 'rating' &&
          typeof poll.averageRating === 'number'
        ) {
          const maxScale = poll.ratingScale?.max || poll.options?.length || 5;
          avgHtml = `<div class="agora-avg-pill">Average Rating: &#9733; ${escHtml(poll.averageRating)} / ${escHtml(maxScale)}</div>`;
        }
        const opts = Array.isArray(poll.options) ? poll.options : [];
        const denom = Math.max(1, total);
        const optsHtml = opts
          .map((opt) => {
            const label = escHtml(opt.label || opt.text || opt.id);
            if (!poll.resultsRevealed) {
              return `<div class="agora-poll-opt"><div class="agora-poll-opt-row"><span>${label}</span></div></div>`;
            }
            const count = counts[opt.id] || 0;
            const pct = total > 0 ? Math.round((count / denom) * 100) : 0;
            return `<div class="agora-poll-opt"><div class="agora-poll-opt-row"><span>${label}</span><span>${count} (${pct}%)</span></div><div class="agora-bar-track"><div class="agora-bar-fill" style="width:${pct}%;"></div></div></div>`;
          })
          .join('');
        const footerNote = poll.resultsRevealed
          ? `Total votes: ${total}`
          : `Voting ${escHtml(poll.status || 'open')} on your phone &middot; results hidden until revealed`;
        container.innerHTML = `<div class="agora-slide-poll"><div class="agora-poll-head"><strong>${escHtml(poll.question)}</strong><span class="agora-poll-badge">${escHtml(typeLabel)}</span></div>${avgHtml}<div class="agora-poll-opts${opts.length > 5 ? ' compact' : ''}">${optsHtml}</div><div style="margin-top:0.5rem;color:#a1a1aa;font-size:0.85em;">${footerNote}</div></div>`;

        if (
          role === 'presenter' &&
          token &&
          poll.status === 'open' &&
          !poll.resultsRevealed &&
          poll.pollId.startsWith('deck-poll-')
        ) {
          const revealBtn = document.createElement('button');
          revealBtn.type = 'button';
          revealBtn.className = 'agora-reveal-results';
          revealBtn.textContent = 'Show poll results';
          const feedback = document.createElement('span');
          feedback.setAttribute('role', 'status');
          revealBtn.addEventListener('click', () => {
            revealBtn.disabled = true;
            fetch(
              `/api/v1/sessions/${encodeURIComponent(sessionId!)}/polls/${encodeURIComponent(poll.pollId)}/reveal`,
              {
                method: 'POST',
                headers: { Authorization: `Bearer ${token}` },
              },
            )
              .then((response) => {
                if (!response.ok) throw new Error('Poll results could not be shown.');
                refreshSessionState(false);
              })
              .catch(() => {
                feedback.textContent = 'Could not show results. Try again.';
                revealBtn.disabled = false;
              });
          });
          container.firstElementChild?.append(revealBtn, feedback);
        }
      }

      function renderQaInto(container: HTMLElement, items: SlideQuestionItem[]): void {
        const visible = [...(items || [])]
          .filter((q) => q.status !== 'dismissed')
          .sort((a, b) => (b.upvotes || 0) - (a.upvotes || 0));
        const cards =
          visible.length === 0
            ? '<p style="color:#a1a1aa;margin:0.5rem 0 0 0;">No audience questions submitted yet.</p>'
            : visible
                .slice(0, 8)
                .map(
                  (q) =>
                    `<div class="agora-qa-card"><div class="agora-qa-meta"><span class="agora-qa-votes">&#9650; ${q.upvotes || 0}</span><span class="agora-qa-status ${escHtml(q.status)}">${escHtml(q.status)}</span><span>${escHtml(q.participantName || 'Anonymous')}</span><span>&bull; ${escHtml(q.slideId)}</span></div><div style="font-weight:600;color:#fafafa;">${escHtml(q.content)}</div></div>`,
                )
                .join('');
        container.innerHTML = `<div class="agora-slide-qa"><div class="agora-poll-head"><strong>Live Audience Q&amp;A</strong><span class="agora-poll-badge">${visible.length} questions</span></div><div class="agora-qa-list">${cards}</div></div>`;
      }

      function slideMount(slide: HTMLElement, type: string, prepared: boolean): HTMLElement | null {
        if (!prepared && slide.getAttribute('data-component') !== type) {
          return slide.querySelector<HTMLElement>(`[data-component="${type}"]`);
        }
        let mount = slide.querySelector<HTMLElement>(`[data-agora-mount="${type}"]`);
        if (!mount) {
          mount = document.createElement('div');
          mount.setAttribute('data-agora-mount', type);
          slide.appendChild(mount);
        }
        return mount;
      }

      function renderCurrentSlideComponents(): void {
        const currentSlide = deck.getCurrentSlide ? deck.getCurrentSlide() : null;
        if (!currentSlide) return;
        const indices = deck.getIndices ? deck.getIndices(currentSlide) : { h: 0, v: 0 };
        const slideId = getSlideId(currentSlide, indices.h || 0, indices.v || 0);
        const slidePolls = sessionState.activePolls.filter(
          (p) => p.slideId === slideId && p.status !== 'draft',
        );
        const authoredPoll = slidePolls.find((p) => p.pollId.startsWith('deck-poll-'));
        const pollHost =
          authoredPoll || currentSlide.getAttribute('data-component') === 'audience-poll'
            ? currentSlide
            : currentSlide.querySelector<HTMLElement>('[data-component="audience-poll"]');
        const poll = authoredPoll || (pollHost ? slidePolls[0] : undefined);
        let pollEl = currentSlide.querySelector<HTMLElement>('[data-agora-mount="audience-poll"]');
        if (poll && pollHost) {
          pollEl = slideMount(currentSlide, 'audience-poll', true);
          if (pollEl && pollEl.parentElement !== pollHost) pollHost.appendChild(pollEl);
          if (pollEl) renderPollInto(pollEl, poll);
        } else if (pollEl) {
          pollEl.remove();
        }

        const slideClouds = sessionState.activeWordClouds.filter(
          (wc) => wc.slideId === slideId && wc.status !== 'draft',
        );
        const cloud =
          slideClouds.find((wc) => wc.promptId.startsWith('deck-wc-')) ||
          slideClouds.find((wc) => wc.status === 'open') ||
          slideClouds[0];
        if (cloud) {
          const cloudEl = slideMount(currentSlide, 'audience-word-cloud', true);
          const terms = cloud.terms || [];
          const displayedTerms = terms.slice(0, 40);
          const density = terms.length > 12 ? 0.8 : 1;
          const maxCount = Math.max(1, terms[0]?.count ?? 1);
          let words = displayedTerms
            .map((term) => {
              const size = density * (0.85 + (0.35 * term.count) / maxCount);
              return `<span style="font-size:${size.toFixed(2)}em">${escHtml(term.term)}</span>`;
            })
            .join('');
          if (terms.length > displayedTerms.length) {
            words += `<span>+${terms.length - displayedTerms.length} more</span>`;
          }
          if (cloudEl) {
            cloudEl.innerHTML = `<div class="agora-slide-poll agora-slide-cloud"><strong>${escHtml(cloud.prompt)}</strong><div class="agora-cloud-terms">${words || 'Send a word from your phone.'}</div></div>`;
          }
        }

        const qaEl = slideMount(currentSlide, 'audience-qa', false);
        if (qaEl) {
          if (stage) {
            qaEl.innerHTML = '<div class="agora-slide-qa"><strong>Audience Q&amp;A</strong></div>';
          } else {
            renderQaInto(qaEl, sessionState.questions);
          }
        }
        if ((pollEl || cloud || qaEl) && typeof deck.layout === 'function') {
          deck.layout();
        }
      }

      function refreshSessionState(follow: boolean): void {
        const version = ++refreshVersion;
        const navigation = navigationVersion;
        const fetchOpts = token ? { headers: { Authorization: `Bearer ${token}` } } : undefined;
        const stateUrl = new URL(
          `/api/v1/sessions/${encodeURIComponent(safeSessionId)}`,
          window.location.origin,
        );
        fetch(stateUrl.toString(), fetchOpts)
          .then((res) => (res.ok ? (res.json() as Promise<RuntimeSessionSnapshot>) : null))
          .then((data) => {
            if (!data || version !== refreshVersion) return;
            sessionState.activePolls = data.activePolls || [];
            sessionState.activeWordClouds = data.activeWordClouds || [];
            sessionState.questions = data.questions || [];
            if (stage && !stageReady && data.session) {
              if (!stageMoved) {
                const stageSlide = (data.slides || []).find(
                  (s) => s.id === data.session?.currentSlideId,
                );
                restoringStage = true;
                try {
                  if (stageSlide) {
                    deck.slide(stageSlide.horizontalIndex, stageSlide.verticalIndex);
                  }
                } finally {
                  restoringStage = false;
                }
              }
              stageReady = true;
              if (stageMoved) publishCurrentSlide();
            } else if (
              follow &&
              navigation === navigationVersion &&
              !controlsNavigation &&
              data.session
            ) {
              const active = (data.slides || []).find((s) => s.id === data.session?.currentSlideId);
              if (active) deck.slide(active.horizontalIndex, active.verticalIndex);
            }
            renderCurrentSlideComponents();
          })
          .catch(() => {});
      }

      const wsEndpoint = new URL(
        `/api/v1/sessions/${encodeURIComponent(safeSessionId)}/ws`,
        window.location.href,
      );
      wsEndpoint.protocol = wsEndpoint.protocol === 'https:' ? 'wss:' : 'ws:';
      wsEndpoint.search = '';
      wsEndpoint.hash = '';
      if (token) wsEndpoint.searchParams.set('token', token);
      const wsUrl = wsEndpoint.toString();

      let ws: WebSocket | null = null;

      function publishCurrentSlide(): void {
        if (
          !controlsNavigation ||
          !stageReady ||
          !token ||
          !ws ||
          ws.readyState !== WebSocket.OPEN
        ) {
          return;
        }
        const slide = deck.getCurrentSlide ? deck.getCurrentSlide() : null;
        if (!slide) return;
        const indices = deck.getIndices ? deck.getIndices(slide) : { h: 0, v: 0 };
        const h = indices.h || 0;
        const v = indices.v || 0;
        ws.send(
          JSON.stringify({
            type: 'slide.changed',
            sessionId,
            payload: { slideId: getSlideId(slide, h, v), horizontalIndex: h, verticalIndex: v },
          }),
        );
      }

      function connect(): void {
        try {
          ws = new WebSocket(wsUrl);
          ws.onopen = () => {
            if (controlsNavigation && stageReady) publishCurrentSlide();
            refreshSessionState(true);
          };
          ws.onmessage = (ev) => {
            try {
              const event = JSON.parse(String(ev.data)) as {
                type?: string;
                payload?: { horizontalIndex?: number; verticalIndex?: number };
              };
              if (event.type === 'slide.changed' && event.payload) {
                navigationVersion += 1;
                if (!controlsNavigation && typeof event.payload.horizontalIndex === 'number') {
                  deck.slide(event.payload.horizontalIndex, event.payload.verticalIndex || 0);
                }
                refreshSessionState(false);
              } else if (
                event.type &&
                event.type !== 'poll.voted' &&
                /^(poll|question|wordcloud)\./.test(event.type)
              ) {
                refreshSessionState(!navigationVersion);
              } else if (event.type === 'session.state') {
                refreshSessionState(true);
              }
            } catch {
              // Ignore malformed messages
            }
          };
          ws.onclose = () => {
            setTimeout(connect, 3000);
          };
        } catch {
          // Offline resilience
        }
      }

      deck.on('slidechanged', () => {
        if (stage && !restoringStage) stageMoved = true;
        if (!restoringStage) publishCurrentSlide();
        renderCurrentSlideComponents();
      });
      connect();
      refreshSessionState(true);
    },
  };

  globalObj.RevealAudience = AgoraRevealPlugin;
  globalObj.AgoraRevealSync = {
    init(): void {
      const deck = globalObj.Reveal;
      if (!deck || typeof deck.on !== 'function' || initialized) return;
      if (deck.isReady?.()) {
        AgoraRevealPlugin.init(deck);
      } else {
        deck.on('ready', () => AgoraRevealPlugin.init(deck));
      }
    },
  };

  if (typeof document !== 'undefined') {
    if (document.readyState === 'complete' || document.readyState === 'interactive') {
      setTimeout(() => globalObj.AgoraRevealSync?.init(), 100);
    } else {
      document.addEventListener('DOMContentLoaded', () => {
        globalObj.AgoraRevealSync?.init();
      });
    }
  }
}

export function serializeAgoraRevealRuntimeJs(): string {
  return `(${installAgoraRevealRuntime.toString()})(typeof window !== 'undefined' ? window : globalThis);`;
}
