import type { Presentation, PresentationSession } from '@agora/contracts';
import { escapeHtml, serializeInlineJson } from './web-shells';

export function renderProjectorStage(
  session: PresentationSession,
  presentation: Presentation,
  token: string,
  hasDeck: boolean,
): string {
  const sessionId = encodeURIComponent(session.id);
  const audiencePath = `/audience/${sessionId}`;
  const deckQuery = new URLSearchParams({ sessionId: session.id, token, role: 'stage' });
  const deckSrc = `/deck/${encodeURIComponent(presentation.id)}/index.html?${deckQuery}`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="referrer" content="no-referrer" />
  <title>${escapeHtml(presentation.title)} — Agora Projector View</title>
  <style>
    :root { color-scheme: dark; font: 1rem/1.5 system-ui, sans-serif; color: #f8fafc; background: #090d16; }
    * { box-sizing: border-box; }
    body { margin: 0; }
    [hidden] { display: none !important; }
    iframe { display: block; border: 0; width: 100%; height: 100dvh; }
    #stage-fallback { min-height: 100dvh; display: grid; place-items: center; padding: 3rem 1.5rem; font-size: clamp(1.5rem, 5vw, 4rem); }
    #stage-fallback .projector-questions-list { display: none; }
    button, a { color: inherit; }
    button { font: inherit; min-height: 44px; padding: .4rem .8rem; border: 1px solid #617294; border-radius: .55rem; background: #131b2e; cursor: pointer; }
    button:hover { background: #263c67; }
    button:disabled { opacity: .7; cursor: wait; }
    :focus-visible { outline: 3px solid #a9c5ff; outline-offset: 3px; }
    .stage-controls { position: fixed; top: .75rem; right: .75rem; display: flex; flex-wrap: wrap; gap: .5rem; z-index: 1; }
    .stage-controls button { display: grid; place-items: center; width: 44px; padding: 0; font-size: 1.125rem; }
    .stage-panel { position: fixed; z-index: 2; top: 0; right: 0; bottom: 0; width: min(100%, 28rem); overflow: auto; padding: 1.25rem; background: #131b2e; border-left: 1px solid #334361; box-shadow: -1rem 0 3rem #0008; }
    #join-panel { animation: enter .2s ease-out; }
    @keyframes enter { from { transform: translateX(100%); } to { transform: translateX(0); } }
    @media (prefers-reduced-motion: reduce) { #join-panel { animation: none; } }
    .panel-heading { display: flex; justify-content: space-between; align-items: center; gap: 1rem; margin-bottom: 1.25rem; }
    h2 { margin: 0; }
    .join-qr { display: block; width: min(100%, 20rem); height: auto; margin: 1.5rem auto; border: .75rem solid white; background: white; }
    #join-panel a, li, #selected-question { overflow-wrap: anywhere; }
    ul { list-style: none; padding: 0; }
    li { padding: .9rem 0; border-top: 1px solid #334361; }
    li p { margin: .25rem 0 .75rem; white-space: pre-wrap; }
    .question-meta { color: #b4c3dd; font-size: .9rem; }
    .question-actions { display: flex; flex-wrap: wrap; gap: .5rem; }
    #question-display { position: fixed; inset: auto 1rem 1rem; z-index: 1; max-width: 48rem; margin-inline: auto; padding: 1rem 1.25rem; background: #131b2e; border: 1px solid #617294; border-radius: .75rem; }
    #selected-question { white-space: pre-wrap; margin: 0 0 .75rem; font-size: clamp(1.2rem, 3vw, 2rem); }
    #stage-status { position: fixed; bottom: .75rem; left: .75rem; z-index: 3; background: #131b2e; }
    #stage-status:not(:empty) { padding: .4rem .75rem; border-radius: .5rem; }
  </style>
</head>
<body>
  ${
    hasDeck
      ? `<iframe id="projector-deck-frame" src="${escapeHtml(deckSrc)}" title="${escapeHtml(presentation.title)} slide deck" referrerpolicy="no-referrer" allowfullscreen></iframe>`
      : '<main id="stage-fallback" aria-live="polite"></main>'
  }
  <nav class="stage-controls" aria-label="Presentation controls">
    <button id="toggle-qa" aria-expanded="false" aria-controls="qa-panel" aria-keyshortcuts="Q" aria-label="Q&amp;A" title="Q&amp;A"><span aria-hidden="true">❔</span></button>
    <button id="toggle-join" aria-expanded="false" aria-controls="join-panel" aria-keyshortcuts="J" aria-label="Join QR" title="Join QR"><span aria-hidden="true">👥</span></button>
    <button id="end-session" aria-label="End session" title="End session">
      <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="currentColor">
        <rect x="4" y="4" width="12" height="12" rx="2" />
      </svg>
    </button>
  </nav>
  <aside class="stage-panel" id="qa-panel" aria-labelledby="qa-heading" hidden>
    <div class="panel-heading"><h2 id="qa-heading">Audience Q&amp;A</h2><button id="close-qa">Close</button></div>
    <div id="qa-status" role="status"></div>
    <ul id="questions"></ul>
  </aside>
  <aside class="stage-panel" id="join-panel" aria-labelledby="join-heading" hidden>
    <div class="panel-heading"><h2 id="join-heading">Join the session</h2><button id="close-join">Close</button></div>
    ${session.qrCodeDataUrl ? `<img class="join-qr" width="320" height="320" src="${escapeHtml(session.qrCodeDataUrl)}" alt="Scan to join the session" />` : ''}
    <a href="${audiencePath}" target="_blank" rel="noopener">${escapeHtml(session.audienceUrl || audiencePath)}</a>
  </aside>
  <section id="question-display" aria-label="Selected audience question" hidden>
    <p id="selected-question"></p>
    <button id="clear-question">Hide question</button>
  </section>
  <div id="stage-status" role="status"></div>
  <script>
    const sessionId = ${serializeInlineJson(session.id)};
    const token = ${serializeInlineJson(token)};
    const sessionPath = '/api/v1/sessions/' + encodeURIComponent(sessionId);
    const frame = document.getElementById('projector-deck-frame');
    const fallback = document.getElementById('stage-fallback');
    const status = document.getElementById('stage-status');
    const qaStatus = document.getElementById('qa-status');
    const questions = document.getElementById('questions');
    const display = document.getElementById('question-display');
    const selected = document.getElementById('selected-question');
    const end = document.getElementById('end-session');
    let activePanel = null;
    let state;
    let refreshVersion = 0;
    let navigating = false;
    let socket;
    let retry;
    let closing = false;

    async function api(path, method = 'GET', body) {
      const response = await fetch(path, {
        method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (!response.ok) throw new Error('Request failed (' + response.status + ').');
      return response.json();
    }

    function setPanel(panel) {
      if (activePanel) {
        document.getElementById(activePanel + '-panel').hidden = true;
        document.getElementById('toggle-' + activePanel).setAttribute('aria-expanded', 'false');
      }
      activePanel = panel;
      if (panel) {
        document.getElementById(panel + '-panel').hidden = false;
        document.getElementById('toggle-' + panel).setAttribute('aria-expanded', 'true');
        document.getElementById('close-' + panel).focus();
        if (panel === 'qa') void refresh();
      }
    }

    function toggle(panel) {
      if (activePanel === panel) closePanel();
      else setPanel(panel);
    }

    function closePanel() {
      const previous = activePanel;
      setPanel(null);
      if (previous) document.getElementById('toggle-' + previous).focus();
    }

    for (const panel of ['qa', 'join']) {
      document.getElementById('toggle-' + panel).addEventListener('click', () => toggle(panel));
      document.getElementById('close-' + panel).addEventListener('click', closePanel);
    }

    function renderQuestions(items) {
      const previous = document.activeElement;
      const focusId = questions.contains(previous) ? previous.id : '';
      const fragment = document.createDocumentFragment();
      const visible = items.filter(q => q.status !== 'dismissed').sort((a, b) => b.upvotes - a.upvotes);
      if (!visible.length) {
        const empty = document.createElement('li');
        empty.textContent = 'No audience questions yet.';
        fragment.append(empty);
      }
      for (const question of visible) {
        const item = document.createElement('li');
        const text = document.createElement('p');
        text.textContent = question.content;
        const meta = document.createElement('div');
        meta.className = 'question-meta';
        meta.textContent = question.upvotes + ' votes · ' + question.status;
        const actions = document.createElement('div');
        actions.className = 'question-actions';
        const show = document.createElement('button');
        show.id = 'show-' + question.id;
        show.textContent = 'Show on screen';
        show.addEventListener('click', () => {
          selected.textContent = question.content;
          display.hidden = false;
          setPanel(null);
          document.getElementById('clear-question').focus();
        });
        actions.append(show);
        for (const [label, value] of [['Mark answered', 'answered'], ['Dismiss', 'dismissed']]) {
          if (question.status === value) continue;
          const button = document.createElement('button');
          button.id = value + '-' + question.id;
          button.textContent = label;
          button.addEventListener('click', async () => {
            button.disabled = true;
            try {
              await api(sessionPath + '/questions/' + encodeURIComponent(question.id), 'PATCH', { status: value });
              qaStatus.textContent = value === 'answered' ? 'Question marked answered.' : 'Question dismissed.';
              await refresh();
            } catch {
              qaStatus.textContent = 'Could not update the question. Try again.';
              button.disabled = false;
            }
          });
          actions.append(button);
        }
        item.append(meta, text, actions);
        fragment.append(item);
      }
      questions.replaceChildren(fragment);
      if (focusId && activePanel === 'qa') (document.getElementById(focusId) || document.getElementById('close-qa')).focus();
    }

    function hideQuestion() {
      display.hidden = true;
      selected.textContent = '';
      document.getElementById('toggle-qa').focus();
    }

    document.getElementById('clear-question').addEventListener('click', hideQuestion);

    async function refresh() {
      const version = ++refreshVersion;
      try {
        const next = await api(sessionPath);
        const fragment = fallback
          ? await fetch('/projector/' + encodeURIComponent(sessionId) + '?fragment=1').then(r => {
              if (!r.ok) throw new Error('Slide unavailable');
              return r.text();
            })
          : null;
        if (version !== refreshVersion) return;
        state = next;
        end.hidden = next.session.status === 'completed';
        if (activePanel === 'qa') renderQuestions(next.questions || []);
        if (fallback) fallback.innerHTML = fragment;
      } catch {
        if (activePanel === 'qa' && !questions.children.length) {
          const message = document.createElement('li');
          message.textContent = 'Could not load questions. Reopen this panel to try again.';
          questions.append(message);
        }
      }
    }

    end.addEventListener('click', async () => {
      if (!window.confirm('End this live session?')) return;
      end.disabled = true;
      try {
        await api(sessionPath + '/complete', 'POST');
        end.hidden = true;
        status.textContent = 'Session ended.';
      } catch {
        status.textContent = 'Could not end the session. Try again.';
      } finally {
        end.disabled = false;
      }
    });

    const revealKeys = { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, PageUp: 33, PageDown: 34, ' ': 32, Home: 36, End: 35, n: 78, p: 80, h: 72, k: 75, l: 76 };
    async function navigateFallback(key) {
      if (navigating || state?.session.status !== 'live') return;
      const slides = [...state.slides].sort((a, b) => a.order - b.order);
      const index = slides.findIndex(slide => slide.id === state.session.currentSlideId);
      const current = slides[index];
      const indexDirections = { PageUp: -1, p: -1, PageDown: 1, n: 1, ' ': 1 };
      const horizontal = { ArrowLeft: -1, h: -1, ArrowRight: 1, l: 1 }[key];
      const vertical = { ArrowUp: -1, k: -1, ArrowDown: 1 }[key];
      const target = key === 'Home' ? slides[0] : key === 'End' ? slides.at(-1)
        : key in indexDirections ? slides[index + indexDirections[key]]
        : !current ? undefined : slides.find(slide => horizontal
          ? slide.horizontalIndex === current.horizontalIndex + horizontal && slide.verticalIndex === 0
          : slide.horizontalIndex === current.horizontalIndex && slide.verticalIndex === current.verticalIndex + vertical);
      if (!target || target === current) return;
      navigating = true;
      try {
        await api(sessionPath + '/slide', 'POST', { slideId: target.id, horizontalIndex: target.horizontalIndex, verticalIndex: target.verticalIndex });
        await refresh();
      } catch {
        status.textContent = 'Could not change slides. Try again.';
      } finally {
        navigating = false;
      }
    }

    function handleKey(event, insideFrame = false) {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
      if (key === 'Escape' && (activePanel || !display.hidden)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (activePanel) closePanel();
        else hideQuestion();
        return;
      }
      if (event.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      if (key === 'q' || key === 'j') {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!event.repeat) toggle(key === 'q' ? 'qa' : 'join');
        return;
      }
      if (key === 'f' && !event.repeat && document.fullscreenEnabled) {
        event.preventDefault();
        event.stopImmediatePropagation();
        const change = document.fullscreenElement
          ? document.exitFullscreen() : document.documentElement.requestFullscreen();
        void change.catch(() => { status.textContent = 'Could not change fullscreen mode.'; });
        return;
      }
      if (insideFrame || !(key in revealKeys) || (key === ' ' && event.target.closest?.('button, a'))) return;
      const reveal = frame?.contentWindow?.Reveal;
      if (reveal?.triggerKey) {
        event.preventDefault();
        reveal.triggerKey(event.shiftKey && key === ' ' ? 80 : revealKeys[key]);
      } else if (fallback) {
        event.preventDefault();
        void navigateFallback(event.shiftKey && key === ' ' ? 'p' : key);
      }
    }

    window.addEventListener('keydown', handleKey, true);
    frame?.addEventListener('load', () => {
      frame.contentWindow.addEventListener('keydown', event => handleKey(event, true), true);
    });

    function connect() {
      socket = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + sessionPath + '/ws');
      socket.addEventListener('open', () => void refresh());
      socket.addEventListener('message', event => {
        try {
          const type = JSON.parse(event.data).type;
          if (type?.startsWith('question.') || type === 'slide.changed' || type === 'session.state' || type === 'session.completed') void refresh();
        } catch { /* Ignore malformed events. */ }
      });
      socket.addEventListener('close', () => { if (!closing) retry = setTimeout(connect, 2000); });
    }

    window.addEventListener('pagehide', () => {
      closing = true;
      clearTimeout(retry);
      socket?.close();
    });
    window.addEventListener('pageshow', event => {
      if (event.persisted) { closing = false; connect(); }
    });
    void refresh();
    connect();
  </script>
</body>
</html>`;
}
