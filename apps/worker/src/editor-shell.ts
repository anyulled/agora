import { type Presentation, REVEAL_THEMES, REVEAL_TRANSITIONS } from '@agora/contracts';
import { escapeHtml, serializeInlineJson } from './web-shells';

/**
 * Route: GET /admin/editor/:presentationId
 * Built-in 2D (4-direction) Reveal.js Visual Studio hosted directly on Cloudflare Worker.
 */
export interface DeckEditorPageShellOptions {
  localDevToken?: string;
  accessEmail?: string;
  publicOrigin?: string;
}

function stripEditorTrailingSlashes(raw: string | undefined): string {
  let out = (raw || '').trim();
  while (out.endsWith('/')) {
    out = out.slice(0, -1);
  }
  return out;
}

export function renderDeckEditorPageShell(
  presentation: Presentation,
  options?: DeckEditorPageShellOptions,
): string {
  const safePresId = serializeInlineJson(presentation.id);
  const safePresTitle = serializeInlineJson(presentation.title || 'Untitled Presentation');
  const safeThemes = serializeInlineJson(REVEAL_THEMES);
  const safeTransitions = serializeInlineJson(REVEAL_TRANSITIONS);
  const accessEmail = options?.accessEmail?.trim() || '';
  const safeAccessEmail = serializeInlineJson(accessEmail);
  const safeLocalDevToken = serializeInlineJson(options?.localDevToken ?? '');
  const publicOrigin = stripEditorTrailingSlashes(options?.publicOrigin);
  const safePublicOrigin = serializeInlineJson(publicOrigin);

  const themeOptions = REVEAL_THEMES.map(
    (t) => `<option value="${t}">${t[0]!.toUpperCase()}${t.slice(1)}</option>`,
  ).join('');
  const transitionOptions = REVEAL_TRANSITIONS.map(
    (tr) => `<option value="${tr}">${tr[0]!.toUpperCase()}${tr.slice(1)}</option>`,
  ).join('');

  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>2D Reveal.js Studio — ${escapeHtml(presentation.title || 'Untitled')}</title>
    <style>
      :root {
        color-scheme: dark;
        --bg: #070b14;
        --panel: #101829;
        --panel-alt: #162138;
        --border: #253454;
        --text: #f8fafc;
        --muted: #94a3b8;
        --primary: #3b82f6;
        --primary-hover: #2563eb;
        --success: #10b981;
        --danger: #ef4444;
        font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      }
      * { box-sizing: border-box; }
      html, body { margin: 0; height: 100%; background: var(--bg); color: var(--text); }
      body { display: grid; grid-template-rows: auto 1fr; overflow: hidden; }
      button, input, select, textarea { font: inherit; color: inherit; }
      button {
        cursor: pointer; border-radius: 8px; border: 1px solid var(--border);
        background: var(--panel-alt); padding: 0.42rem 0.72rem; font-weight: 600; font-size: 0.84rem;
      }
      button:hover:not(:disabled) { border-color: #60a5fa; }
      button:disabled { opacity: 0.4; cursor: not-allowed; }
      button:focus-visible, input:focus-visible, select:focus-visible, textarea:focus-visible, a:focus-visible {
        outline: 2px solid #60a5fa; outline-offset: 2px;
      }
      .btn-primary { background: var(--primary); border-color: var(--primary); color: #fff; }
      .btn-primary:hover:not(:disabled) { background: var(--primary-hover); }
      .btn-success { background: #059669; border-color: #059669; color: #fff; }
      .btn-danger { background: rgba(239, 68, 68, 0.16); border-color: rgba(239, 68, 68, 0.5); color: #fca5a5; }

      .topbar {
        display: flex; flex-wrap: wrap; align-items: center; gap: 0.6rem;
        padding: 0.65rem 1rem; background: var(--panel); border-bottom: 1px solid var(--border);
      }
      .topbar-back {
        color: #93c5fd; text-decoration: none; font-weight: 600; font-size: 0.9rem;
        padding: 0.35rem 0.6rem; border-radius: 8px; border: 1px solid var(--border);
      }
      .topbar input, .topbar select {
        background: #090e1a; border: 1px solid var(--border); border-radius: 8px;
        padding: 0.38rem 0.6rem; font-size: 0.85rem;
      }
      .topbar-title { min-width: 180px; flex: 1; font-weight: 700; }
      .topbar-spacer { flex: 0 0 auto; display: flex; align-items: center; gap: 0.5rem; margin-left: auto; }
      .save-status { font-size: 0.8rem; color: var(--muted); }
      .save-status.error { color: #fca5a5; }
      .save-status.ok { color: #6ee7b7; }

      .workspace {
        display: grid; grid-template-columns: 310px minmax(0, 1fr) 360px;
        min-height: 0; height: 100%;
      }
      .pane {
        display: flex; flex-direction: column; min-height: 0; background: var(--panel);
        border-right: 1px solid var(--border);
      }
      .pane:last-child { border-right: none; border-left: 1px solid var(--border); }
      .pane-head {
        padding: 0.65rem 0.85rem; border-bottom: 1px solid var(--border);
        display: flex; flex-direction: column; gap: 0.5rem; background: rgba(16, 24, 41, 0.95);
      }
      .pane-title-row { display: flex; justify-content: space-between; align-items: center; }
      .pane-title-row h2 { margin: 0; font-size: 0.9rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); }
      .toolbar { display: flex; flex-wrap: wrap; gap: 0.35rem; }

      .grid-scroll {
        flex: 1; overflow: auto; padding: 0.75rem;
        display: flex; align-items: flex-start; gap: 0.65rem;
      }
      .grid-col {
        flex: 0 0 132px; display: flex; flex-direction: column; gap: 0.5rem;
        background: rgba(7, 11, 20, 0.55); border: 1px solid var(--border);
        border-radius: 10px; padding: 0.45rem;
      }
      .grid-col-head {
        font-size: 0.72rem; color: var(--muted); font-weight: 700;
        display: flex; justify-content: space-between; padding: 0 0.15rem;
      }
      .slide-cell {
        text-align: left; padding: 0.55rem; border-radius: 8px;
        background: var(--panel-alt); border: 1px solid var(--border);
        display: grid; gap: 0.25rem; width: 100%;
      }
      .slide-cell.active { border-color: #60a5fa; box-shadow: 0 0 0 2px rgba(59, 130, 246, 0.35); background: #1c2c4a; }
      .slide-cell-coord { font-size: 0.7rem; color: #93c5fd; font-weight: 700; }
      .slide-cell-title {
        font-size: 0.8rem; font-weight: 600; overflow: hidden;
        text-overflow: ellipsis; white-space: nowrap;
      }
      .slide-cell-badges { display: flex; gap: 0.25rem; flex-wrap: wrap; }
      .badge {
        font-size: 0.65rem; padding: 0.08rem 0.35rem; border-radius: 999px;
        background: rgba(59, 130, 246, 0.2); color: #bfdbfe;
      }
      .badge.qa { background: rgba(16, 185, 129, 0.22); color: #6ee7b7; }

      .preview-pane { display: flex; flex-direction: column; min-height: 0; background: #04070e; }
      .preview-bar {
        display: flex; justify-content: space-between; align-items: center; gap: 0.5rem;
        padding: 0.5rem 0.85rem; background: var(--panel); border-bottom: 1px solid var(--border);
        font-size: 0.85rem; color: var(--muted);
      }
      .preview-wrap { flex: 1; padding: 0.85rem; display: flex; min-height: 0; }
      #deck-preview-frame {
        width: 100%; height: 100%; border: 1px solid var(--border);
        border-radius: 12px; background: #000;
      }

      .inspector-scroll { flex: 1; overflow-y: auto; padding: 0.85rem; display: grid; gap: 0.75rem; align-content: start; }
      .field { display: grid; gap: 0.28rem; }
      .field label { font-size: 0.78rem; color: var(--muted); font-weight: 600; }
      .field input, .field select, .field textarea {
        width: 100%; background: #090e1a; border: 1px solid var(--border);
        border-radius: 8px; padding: 0.48rem 0.6rem; font-size: 0.86rem;
      }
      .field textarea { resize: vertical; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; line-height: 1.45; }
      .two-col { display: grid; grid-template-columns: 1fr 1fr; gap: 0.5rem; }
      .checkbox-row { display: flex; align-items: center; gap: 0.5rem; font-size: 0.85rem; }
      .checkbox-row input { width: auto; }
      details.css-box { border: 1px solid var(--border); border-radius: 8px; padding: 0.5rem 0.65rem; background: rgba(7, 11, 20, 0.45); }
      details.css-box summary { cursor: pointer; font-size: 0.82rem; font-weight: 600; color: var(--muted); }


      @media (max-width: 1080px) {
        body { overflow: auto; }
        .workspace { grid-template-columns: 1fr; height: auto; }
        .preview-wrap { min-height: 420px; }
      }
    </style>
  </head>
  <body>
    <header class="topbar">
      <a href="/admin" class="topbar-back">&larr; Admin</a>
      <input id="deck-title" class="topbar-title" type="text" aria-label="Presentation title" value="${escapeHtml(presentation.title || 'Untitled Presentation')}" />
      <label for="deck-theme" class="save-status">Theme</label>
      <select id="deck-theme" aria-label="Reveal.js theme">${themeOptions}</select>
      <label for="deck-transition" class="save-status">Transition</label>
      <select id="deck-transition" aria-label="Slide transition">${transitionOptions}</select>
      ${
        accessEmail
          ? `<span class="save-status" title="Authenticated via Cloudflare Access">${escapeHtml(accessEmail)}</span>`
          : ''
      }
      <input id="editor-admin-token" type="password" placeholder="Admin token" aria-label="Admin token" style="width: 145px;${accessEmail ? ' display: none;' : ''}" />
      <button type="button" id="btn-apply-token"${accessEmail ? ' style="display: none;"' : ''}>Load</button>
      <div class="topbar-spacer">
        <span id="save-status" class="save-status" aria-live="polite">Ready</span>
        <button type="button" id="btn-save-deck" class="btn-primary">Save Deck</button>
        <a id="link-view-deck" href="${escapeHtml(publicOrigin)}/deck/${encodeURIComponent(presentation.id)}/index.html" target="_blank" rel="noopener" class="topbar-back">Present Deck</a>
        <button type="button" id="btn-launch-session" class="btn-success">Start Live Session</button>
      </div>
    </header>

    <main class="workspace">
      <section class="pane" aria-label="2D Slide Matrix">
        <div class="pane-head">
          <div class="pane-title-row">
            <h2>2D Slide Grid (4-Direction)</h2>
            <span id="slide-count-label" class="save-status">0 slides</span>
          </div>
          <div class="toolbar">
            <button type="button" id="btn-add-h" title="Add horizontal slide column">+ Slide &rarr;</button>
            <button type="button" id="btn-add-v" title="Add vertical sub-slide below current">+ Sub-slide &darr;</button>
            <button type="button" id="btn-dup-slide" title="Duplicate selected slide">Duplicate</button>
            <button type="button" id="btn-del-slide" class="btn-danger" title="Delete selected slide">Delete</button>
          </div>
          <div class="toolbar" aria-label="Move selected slide">
            <button type="button" id="btn-move-left" title="Move slide left">&larr;</button>
            <button type="button" id="btn-move-up" title="Move slide up in stack">&uarr;</button>
            <button type="button" id="btn-move-down" title="Move slide down in stack">&darr;</button>
            <button type="button" id="btn-move-right" title="Move slide right">&rarr;</button>
          </div>
        </div>
        <div id="grid-container" class="grid-scroll" role="grid" aria-label="2D slide layout"></div>
      </section>

      <section class="preview-pane" aria-label="Live Reveal.js Preview">
        <div class="preview-bar">
          <span id="preview-coord">Column 1 &middot; Row 1 (0, 0)</span>
          <div class="toolbar">
            <button type="button" id="btn-prev-left" aria-label="Preview left">&larr;</button>
            <button type="button" id="btn-prev-up" aria-label="Preview up">&uarr;</button>
            <button type="button" id="btn-prev-down" aria-label="Preview down">&darr;</button>
            <button type="button" id="btn-prev-right" aria-label="Preview right">&rarr;</button>
          </div>
        </div>
        <div class="preview-wrap">
          <iframe id="deck-preview-frame" title="Live Reveal.js 2D slide preview" sandbox="allow-scripts allow-same-origin"></iframe>
        </div>
      </section>

      <aside class="pane" aria-label="Slide Inspector">
        <div class="pane-head">
          <div class="pane-title-row">
            <h2>Slide Inspector</h2>
            <span id="inspector-coord" class="save-status">(0, 0)</span>
          </div>
        </div>
        <div class="inspector-scroll">
          <div class="two-col">
            <div class="field">
              <label for="slide-title">Slide Title</label>
              <input id="slide-title" type="text" />
            </div>
            <div class="field">
              <label for="slide-id">Slide ID</label>
              <input id="slide-id" type="text" />
            </div>
          </div>
          <div class="two-col">
            <div class="field">
              <label for="slide-format">Authoring Format</label>
              <select id="slide-format">
                <option value="markdown">Markdown</option>
                <option value="html">HTML</option>
              </select>
            </div>
            <div class="field">
              <label for="slide-transition">Slide Transition</label>
              <select id="slide-transition">
                <option value="">Deck Default</option>
                ${transitionOptions}
              </select>
            </div>
          </div>

          <div class="field">
            <label for="slide-content">Slide Content</label>
            <div class="toolbar" style="margin-bottom: 0.25rem;">
              <button type="button" data-snippet="heading">Heading</button>
              <button type="button" data-snippet="bullets">Bullets</button>
              <button type="button" data-snippet="code">Code</button>
              <button type="button" data-snippet="fragment">Fragment</button>
              <button type="button" data-snippet="cols">2-Col</button>
              <button type="button" id="btn-upload-img">Upload Image</button>
              <input id="slide-img-input" type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml" hidden />
            </div>
            <textarea id="slide-content" rows="10"></textarea>
          </div>

          <div class="two-col">
            <div class="field">
              <label for="slide-bg-color">Background Color</label>
              <input id="slide-bg-color" type="text" placeholder="#0f172a" />
            </div>
            <div class="field">
              <label for="slide-bg-image">Background Image</label>
              <input id="slide-bg-image" type="text" placeholder="images/hero.png or https://..." list="uploaded-images-list" />
              <datalist id="uploaded-images-list"></datalist>
            </div>
          </div>

          <div class="field">
            <label for="slide-interaction">Audience interaction</label>
            <select id="slide-interaction" aria-describedby="slide-interaction-help">
              <option value="">None</option>
              <option value="poll">Poll · one answer</option>
              <option value="multiple">Poll · multiple answers</option>
              <option value="binary">Poll · two answers</option>
              <option value="rating">Poll · rating scale</option>
              <option value="word-cloud">Word cloud</option>
              <option value="qa">Q&amp;A</option>
            </select>
            <small id="slide-interaction-help">Starts when you reach this slide in a live session.</small>
          </div>
          <div id="interaction-prompt-field" hidden>
            <div class="field">
              <label for="interaction-prompt">Question or prompt</label>
              <input id="interaction-prompt" type="text" maxlength="280" />
            </div>
          </div>
          <div id="interaction-options-field" hidden>
            <div class="field">
              <label for="interaction-options">Answer options</label>
              <textarea id="interaction-options" rows="3" aria-describedby="interaction-options-help"></textarea>
              <small id="interaction-options-help">Enter 2–10 options, one per line.</small>
            </div>
          </div>

          <div id="interaction-rating-field" hidden>
            <div class="two-col">
              <div class="field">
                <label for="interaction-min">Lowest score</label>
                <input id="interaction-min" type="number" min="0" step="1" />
              </div>
              <div class="field">
                <label for="interaction-max">Highest score</label>
                <input id="interaction-max" type="number" min="1" step="1" />
              </div>
            </div>
            <small>Use 2–10 consecutive scores.</small>
            <div class="two-col">
              <div class="field">
                <label for="interaction-min-label">Low score label (optional)</label>
                <input id="interaction-min-label" type="text" maxlength="100" />
              </div>
              <div class="field">
                <label for="interaction-max-label">High score label (optional)</label>
                <input id="interaction-max-label" type="text" maxlength="100" />
              </div>
            </div>
          </div>

          <div class="field">
            <label for="slide-notes">Speaker Notes</label>
            <textarea id="slide-notes" rows="3" placeholder="Private notes shown in Reveal speaker view (press S)..."></textarea>
          </div>

          <details class="css-box">
            <summary>Deck Custom CSS</summary>
            <div class="field" style="margin-top: 0.5rem;">
              <textarea id="deck-custom-css" rows="4" placeholder=".reveal h1 { letter-spacing: -0.02em; }"></textarea>
            </div>
          </details>
        </div>
      </aside>
    </main>

    <script>
      const presentationId = ${safePresId};
      const REVEAL_THEMES = ${safeThemes};
      const REVEAL_TRANSITIONS = ${safeTransitions};
      const REVEAL_CDN = 'https://cdn.jsdelivr.net/npm/reveal.js@5.1.0';
      const accessEmail = ${safeAccessEmail};
      const localDevToken = ${safeLocalDevToken};
      const publicOrigin = ${safePublicOrigin};

      let storedEditorToken = '';
      try {
        storedEditorToken = sessionStorage.getItem('agora-admin-token') || '';
      } catch {}
      let adminToken = new URLSearchParams(window.location.search).get('token') || storedEditorToken || localDevToken || '';
      const tokenEl = document.getElementById('editor-admin-token');
      tokenEl.value = adminToken;

      let doc = {
        title: ${safePresTitle},
        theme: 'black',
        transition: 'slide',
        customCss: '',
        slides: [],
      };
      let uploadedImages = [];
      let selectedIndex = 0;
      let previewTimer = null;

      const statusEl = document.getElementById('save-status');
      const gridEl = document.getElementById('grid-container');
      const previewFrame = document.getElementById('deck-preview-frame');
      const titleEl = document.getElementById('deck-title');
      const themeEl = document.getElementById('deck-theme');
      const transEl = document.getElementById('deck-transition');
      const customCssEl = document.getElementById('deck-custom-css');
      const slideTitleEl = document.getElementById('slide-title');
      const slideIdEl = document.getElementById('slide-id');
      const slideFormatEl = document.getElementById('slide-format');
      const slideTransEl = document.getElementById('slide-transition');
      const slideContentEl = document.getElementById('slide-content');
      const slideBgColorEl = document.getElementById('slide-bg-color');
      const slideBgImageEl = document.getElementById('slide-bg-image');
      const interactionEl = document.getElementById('slide-interaction');
      const interactionPrompt = document.getElementById('interaction-prompt');
      const interactionOptions = document.getElementById('interaction-options');
      const ratingMin = document.getElementById('interaction-min');
      const ratingMax = document.getElementById('interaction-max');
      const ratingMinLabel = document.getElementById('interaction-min-label');
      const ratingMaxLabel = document.getElementById('interaction-max-label');
      const slideNotesEl = document.getElementById('slide-notes');
      const imgListEl = document.getElementById('uploaded-images-list');

      function setStatus(msg, kind = '') {
        statusEl.textContent = msg;
        statusEl.className = 'save-status' + (kind ? ' ' + kind : '');
      }

      function escHtml(s) {
        return String(s ?? '')
          .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
          .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
      }

      async function api(path, options = {}) {
        const headers = { ...(options.headers || {}) };
        if (!accessEmail && adminToken) headers['x-admin-token'] = adminToken;
        if (!(options.body instanceof FormData) && !headers['Content-Type']) {
          headers['Content-Type'] = 'application/json';
        }
        const res = await fetch('/api/v1' + path, { ...options, headers });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || ('Request failed (' + res.status + ')'));
        return data;
      }

      function compactCoordinates(keepSlideRef) {
        const colsMap = new Map();
        for (const s of doc.slides) {
          const h = Math.max(0, Math.floor(Number(s.horizontalIndex) || 0));
          if (!colsMap.has(h)) colsMap.set(h, []);
          colsMap.get(h).push(s);
        }
        const nextSlides = [];
        const sortedCols = Array.from(colsMap.keys()).sort((a, b) => a - b);
        sortedCols.forEach((colKey, compactH) => {
          const stack = colsMap.get(colKey).slice().sort((a, b) => (a.verticalIndex || 0) - (b.verticalIndex || 0));
          stack.forEach((s, compactV) => {
            s.horizontalIndex = compactH;
            s.verticalIndex = compactV;
            nextSlides.push(s);
          });
        });
        doc.slides = nextSlides;
        if (keepSlideRef) {
          const idx = doc.slides.indexOf(keepSlideRef);
          if (idx >= 0) selectedIndex = idx;
        }
        if (selectedIndex >= doc.slides.length) selectedIndex = Math.max(0, doc.slides.length - 1);
      }

      function renderPreviewSection(s) {
        const attrs = [
          'data-slide-id="' + escHtml(s.id) + '"',
          'data-title="' + escHtml(s.title) + '"',
        ];
        if (s.backgroundColor) attrs.push('data-background-color="' + escHtml(s.backgroundColor) + '"');
        if (s.backgroundImage) attrs.push('data-background-image="' + escHtml(s.backgroundImage) + '"');
        if (s.transition) attrs.push('data-transition="' + escHtml(s.transition) + '"');
        if (s.isQaSlide) attrs.push('data-component="audience-qa"');
        if (s.format === 'markdown') {
          const body = String(s.content || '').replace(/<\\/textarea/gi, '&lt;/textarea');
          const note = s.notes ? '\\n\\nNote:\\n' + String(s.notes).replace(/<\\/textarea/gi, '&lt;/textarea') : '';
          return '<section ' + attrs.join(' ') + ' data-markdown data-separator-notes="^Note:"><textarea data-template>\\n' + body + note + '\\n</textarea></section>';
        }
        const notes = s.notes ? '<aside class="notes">' + escHtml(s.notes) + '</aside>' : '';
        return '<section ' + attrs.join(' ') + '>' + (s.content || '') + notes + '</section>';
      }

      function buildPreviewHtml(targetH, targetV) {
        const cols = new Map();
        for (const s of doc.slides) {
          if (!cols.has(s.horizontalIndex)) cols.set(s.horizontalIndex, []);
          cols.get(s.horizontalIndex).push(s);
        }
        const blocks = [];
        for (const h of Array.from(cols.keys()).sort((a, b) => a - b)) {
          const stack = cols.get(h);
          if (stack.length === 1) blocks.push(renderPreviewSection(stack[0]));
          else blocks.push('<section>' + stack.map(renderPreviewSection).join('') + '</section>');
        }
        const safeCss = String(doc.customCss || '').replace(/<\\/style/gi, '');
        const theme = REVEAL_THEMES.includes(doc.theme) ? doc.theme : 'black';
        const transition = REVEAL_TRANSITIONS.includes(doc.transition) ? doc.transition : 'slide';
        return '<!doctype html><html><head><meta charset="utf-8" /><base href="/deck/' + encodeURIComponent(presentationId) + '/" />' +
          '<link rel="stylesheet" href="' + REVEAL_CDN + '/dist/reset.css" />' +
          '<link rel="stylesheet" href="' + REVEAL_CDN + '/dist/reveal.css" />' +
          '<link rel="stylesheet" href="' + REVEAL_CDN + '/dist/theme/' + theme + '.css" />' +
          '<link rel="stylesheet" href="' + REVEAL_CDN + '/plugin/highlight/monokai.css" />' +
          '<style>.agora-cols{display:grid;grid-template-columns:1fr 1fr;gap:1.5rem;text-align:left;}.reveal .mermaid svg{max-width:100%;max-height:66vh;height:auto;}' + safeCss + '</style></head>' +
          '<body><div class="reveal"><div class="slides">' + blocks.join('') + '</div></div>' +
          '<script src="' + REVEAL_CDN + '/dist/reveal.js"><\\/script>' +
          '<script src="' + REVEAL_CDN + '/plugin/markdown/markdown.js"><\\/script>' +
          '<script src="' + REVEAL_CDN + '/plugin/highlight/highlight.js"><\\/script>' +
          '<script src="' + REVEAL_CDN + '/plugin/notes/notes.js"><\\/script>' +
          '<script src="https://cdn.jsdelivr.net/npm/reveal.js-mermaid-plugin@11.15.0/plugin/mermaid/mermaid.js"><\\/script>' +
          '<script>var lastIndexH=' + targetH + ';Reveal.initialize({hash:false,controls:true,controlsLayout:"edges",progress:true,center:true,transition:"' + transition + '",plugins:[RevealMarkdown,RevealHighlight,RevealNotes,RevealMermaid]}).then(function(){Reveal.slide(' + targetH + ',' + targetV + ');Reveal.on("slidechanged",function(ev){if(typeof ev.indexh==="number"&&ev.indexh!==lastIndexH){lastIndexH=ev.indexh;if((ev.indexv||0)!==0){Reveal.slide(ev.indexh,0);return;}}window.parent.postMessage({type:"agora-preview-slidechanged",h:ev.indexh,v:ev.indexv||0},"*");});});' +
          'window.addEventListener("message",function(ev){if(ev.data&&ev.data.type==="agora-editor-goto"){lastIndexH=Number(ev.data.h)||0;Reveal.slide(lastIndexH,Number(ev.data.v)||0);}});<\\/script>' +
          '</body></html>';
      }

      function schedulePreviewRefresh() {
        if (previewTimer) clearTimeout(previewTimer);
        previewTimer = setTimeout(() => {
          const cur = doc.slides[selectedIndex];
          const h = cur ? cur.horizontalIndex : 0;
          const v = cur ? cur.verticalIndex : 0;
          previewFrame.srcdoc = buildPreviewHtml(h, v);
        }, 250);
      }

      function navigatePreviewToSelected() {
        const cur = doc.slides[selectedIndex];
        if (!cur) return;
        try {
          previewFrame.contentWindow?.postMessage({ type: 'agora-editor-goto', h: cur.horizontalIndex, v: cur.verticalIndex }, '*');
        } catch {}
      }

      function renderGrid() {
        document.getElementById('slide-count-label').textContent = doc.slides.length + ' slide' + (doc.slides.length === 1 ? '' : 's');
        const cols = new Map();
        doc.slides.forEach((s, idx) => {
          if (!cols.has(s.horizontalIndex)) cols.set(s.horizontalIndex, []);
          cols.get(s.horizontalIndex).push({ slide: s, idx });
        });
        const sortedCols = Array.from(cols.keys()).sort((a, b) => a - b);
        gridEl.innerHTML = sortedCols.map((h) => {
          const items = cols.get(h);
          const cells = items.map(({ slide, idx }) => {
            const active = idx === selectedIndex ? ' active' : '';
            const kind = slide.interaction?.kind;
            const label = kind === 'poll' || kind === 'rating' ? 'Poll' : kind === 'word-cloud' ? 'Word cloud' : slide.isQaSlide ? 'Q&amp;A' : '';
            const interactionBadge = label ? '<span class="badge qa">' + label + '</span>' : '';
            return '<button type="button" class="slide-cell' + active + '" data-idx="' + idx + '">' +
              '<span class="slide-cell-coord">(' + slide.horizontalIndex + ', ' + slide.verticalIndex + ')</span>' +
              '<span class="slide-cell-title">' + escHtml(slide.title || 'Untitled') + '</span>' +
              '<span class="slide-cell-badges"><span class="badge">' + escHtml(slide.format) + '</span>' + interactionBadge + '</span>' +
            '</button>';
          }).join('');
          return '<div class="grid-col"><div class="grid-col-head"><span>Col ' + (h + 1) + '</span><span>' + items.length + ' row' + (items.length === 1 ? '' : 's') + '</span></div>' + cells + '</div>';
        }).join('');

        gridEl.querySelectorAll('.slide-cell').forEach((btn) => {
          btn.addEventListener('click', () => {
            selectedIndex = Number(btn.getAttribute('data-idx')) || 0;
            renderAll(false);
            navigatePreviewToSelected();
          });
        });
      }

      function renderInspector() {
        const cur = doc.slides[selectedIndex];
        if (!cur) return;
        const coordText = 'Column ' + (cur.horizontalIndex + 1) + ' · Row ' + (cur.verticalIndex + 1) + ' (' + cur.horizontalIndex + ', ' + cur.verticalIndex + ')';
        document.getElementById('preview-coord').textContent = coordText;
        document.getElementById('inspector-coord').textContent = '(' + cur.horizontalIndex + ', ' + cur.verticalIndex + ')';

        titleEl.value = doc.title || '';
        themeEl.value = doc.theme || 'black';
        transEl.value = doc.transition || 'slide';
        customCssEl.value = doc.customCss || '';

        slideTitleEl.value = cur.title || '';
        slideIdEl.value = cur.id || '';
        slideFormatEl.value = cur.format || 'markdown';
        slideTransEl.value = cur.transition || '';
        slideContentEl.value = cur.content || '';
        slideBgColorEl.value = cur.backgroundColor || '';
        slideBgImageEl.value = cur.backgroundImage || '';
        const interaction = cur.interaction;
        interactionEl.value = interaction?.binary ? 'binary' : interaction?.multiple ? 'multiple' : interaction?.kind || (cur.isQaSlide ? 'qa' : '');
        interactionPrompt.value = interaction?.question || interaction?.prompt || '';
        interactionOptions.value = (interaction?.options || []).join('\\n');
        ratingMin.value = interaction?.ratingScale?.min ?? 1;
        ratingMax.value = interaction?.ratingScale?.max ?? 5;
        ratingMinLabel.value = interaction?.ratingScale?.minLabel || '';
        ratingMaxLabel.value = interaction?.ratingScale?.maxLabel || '';
        updateInteractionFields();
        slideNotesEl.value = cur.notes || '';
        imgListEl.innerHTML = uploadedImages.map((img) => '<option value="' + escHtml(img.relativePath) + '">').join('');
      }

      function renderAll(refreshPreview = true) {
        renderGrid();
        renderInspector();
        if (refreshPreview) schedulePreviewRefresh();
      }

      function syncFieldToSlide(updater, refreshPreview = true) {
        const cur = doc.slides[selectedIndex];
        if (!cur) return;
        updater(cur);
        renderGrid();
        if (refreshPreview) schedulePreviewRefresh();
      }

      titleEl.addEventListener('input', () => { doc.title = titleEl.value; schedulePreviewRefresh(); });
      themeEl.addEventListener('change', () => { doc.theme = themeEl.value; schedulePreviewRefresh(); });
      transEl.addEventListener('change', () => { doc.transition = transEl.value; schedulePreviewRefresh(); });
      customCssEl.addEventListener('input', () => { doc.customCss = customCssEl.value; schedulePreviewRefresh(); });

      slideTitleEl.addEventListener('input', () => syncFieldToSlide((s) => { s.title = slideTitleEl.value; }, false));
      slideIdEl.addEventListener('input', () => syncFieldToSlide((s) => { s.id = slideIdEl.value; }, false));
      slideFormatEl.addEventListener('change', () => syncFieldToSlide((s) => { s.format = slideFormatEl.value; }));
      slideTransEl.addEventListener('change', () => syncFieldToSlide((s) => { s.transition = slideTransEl.value || undefined; }));
      slideContentEl.addEventListener('input', () => syncFieldToSlide((s) => { s.content = slideContentEl.value; }));
      slideBgColorEl.addEventListener('input', () => syncFieldToSlide((s) => { s.backgroundColor = slideBgColorEl.value; }));
      slideBgImageEl.addEventListener('input', () => syncFieldToSlide((s) => { s.backgroundImage = slideBgImageEl.value; }));
      function updateInteractionFields() {
        const kind = interactionEl.value;
        const options = ['poll', 'multiple', 'binary'].includes(kind);
        document.getElementById('interaction-prompt-field').hidden = !options && kind !== 'rating' && kind !== 'word-cloud';
        document.getElementById('interaction-options-field').hidden = !options;
        document.getElementById('interaction-options-help').textContent =
          kind === 'binary' ? 'Enter two options, one per line.' : 'Enter 2–10 options, one per line.';
        document.getElementById('interaction-rating-field').hidden = kind !== 'rating';
      }

      function saveInteractionToSlide() {
        const kind = interactionEl.value;
        syncFieldToSlide((slide) => {
          slide.isQaSlide = kind === 'qa';
          if (['poll', 'multiple', 'binary'].includes(kind)) {
            slide.interaction = {
              kind: 'poll',
              question: interactionPrompt.value.trim(),
              options: interactionOptions.value.split('\\n').map((option) => option.trim()).filter(Boolean),
              multiple: kind === 'multiple',
              binary: kind === 'binary'
            };
          } else if (kind === 'rating') {
            slide.interaction = {
              kind, question: interactionPrompt.value.trim(),
              ratingScale: { min: ratingMin.valueAsNumber, max: ratingMax.valueAsNumber,
                minLabel: ratingMinLabel.value, maxLabel: ratingMaxLabel.value }
            };
          } else if (kind === 'word-cloud') {
            slide.interaction = { kind, prompt: interactionPrompt.value.trim() };
          } else {
            delete slide.interaction;
          }
        }, false);
      }

      interactionEl.addEventListener('change', () => {
        if (interactionEl.value === 'binary' && !interactionOptions.value.trim()) interactionOptions.value = 'Yes\\nNo';
        updateInteractionFields();
        saveInteractionToSlide();
        schedulePreviewRefresh();
      });
      for (const field of [interactionPrompt, interactionOptions, ratingMin, ratingMax, ratingMinLabel, ratingMaxLabel]) {
        field.addEventListener('input', saveInteractionToSlide);
      }
      slideNotesEl.addEventListener('input', () => syncFieldToSlide((s) => { s.notes = slideNotesEl.value; }));

      slideContentEl.addEventListener('keydown', (e) => {
        if (e.key === 'Tab') {
          e.preventDefault();
          const start = slideContentEl.selectionStart;
          const end = slideContentEl.selectionEnd;
          slideContentEl.value = slideContentEl.value.slice(0, start) + '  ' + slideContentEl.value.slice(end);
          slideContentEl.selectionStart = slideContentEl.selectionEnd = start + 2;
          syncFieldToSlide((s) => { s.content = slideContentEl.value; });
        }
      });

      function insertAtCursor(snippet) {
        const start = slideContentEl.selectionStart ?? slideContentEl.value.length;
        const end = slideContentEl.selectionEnd ?? slideContentEl.value.length;
        const curVal = slideContentEl.value;
        slideContentEl.value = curVal.slice(0, start) + snippet + curVal.slice(end);
        syncFieldToSlide((s) => { s.content = slideContentEl.value; });
      }

      document.querySelectorAll('[data-snippet]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const cur = doc.slides[selectedIndex];
          const isMd = !cur || cur.format === 'markdown';
          const kind = btn.getAttribute('data-snippet');
          const snippets = {
            heading: isMd ? '\\n## Section Heading\\n' : '\\n<h2>Section Heading</h2>\\n',
            bullets: isMd ? '\\n- Point one\\n- Point two\\n' : '\\n<ul><li>Point one</li><li>Point two</li></ul>\\n',
            code: isMd ? '\\n\`\`\`ts\\nconst agora = true;\\n\`\`\`\\n' : '\\n<pre><code>const agora = true;</code></pre>\\n',
            fragment: isMd ? '\\nAppears step-by-step <!-- .element: class="fragment" -->\\n' : '\\n<p class="fragment">Appears step-by-step</p>\\n',
            cols: '\\n<div class="agora-cols">\\n  <div><h3>Left</h3><p>Column 1</p></div>\\n  <div><h3>Right</h3><p>Column 2</p></div>\\n</div>\\n',
          };
          if (snippets[kind]) insertAtCursor(snippets[kind]);
        });
      });

      document.getElementById('btn-add-h').addEventListener('click', () => {
        const cur = doc.slides[selectedIndex];
        const insertH = cur ? cur.horizontalIndex + 1 : 0;
        for (const s of doc.slides) {
          if (s.horizontalIndex >= insertH) s.horizontalIndex += 1;
        }
        const created = {
          id: 'slide-' + (doc.slides.length + 1),
          title: 'New Slide',
          horizontalIndex: insertH,
          verticalIndex: 0,
          format: 'markdown',
          content: '## New Slide\\n\\nAdd your content here.',
        };
        doc.slides.push(created);
        compactCoordinates(created);
        renderAll(true);
      });

      document.getElementById('btn-add-v').addEventListener('click', () => {
        const cur = doc.slides[selectedIndex];
        const h = cur ? cur.horizontalIndex : 0;
        const insertV = cur ? cur.verticalIndex + 1 : 0;
        for (const s of doc.slides) {
          if (s.horizontalIndex === h && s.verticalIndex >= insertV) s.verticalIndex += 1;
        }
        const created = {
          id: 'slide-' + (doc.slides.length + 1),
          title: 'Sub-slide',
          horizontalIndex: h,
          verticalIndex: insertV,
          format: 'markdown',
          content: '### Sub-slide\\n\\nVertical stack detail.',
        };
        doc.slides.push(created);
        compactCoordinates(created);
        renderAll(true);
      });

      document.getElementById('btn-dup-slide').addEventListener('click', () => {
        const cur = doc.slides[selectedIndex];
        if (!cur) return;
        for (const s of doc.slides) {
          if (s.horizontalIndex === cur.horizontalIndex && s.verticalIndex > cur.verticalIndex) s.verticalIndex += 1;
        }
        const copy = {
          ...cur,
          id: cur.id + '-copy',
          title: cur.title + ' (Copy)',
          verticalIndex: cur.verticalIndex + 1,
        };
        doc.slides.push(copy);
        compactCoordinates(copy);
        renderAll(true);
      });

      document.getElementById('btn-del-slide').addEventListener('click', () => {
        if (doc.slides.length <= 1) {
          setStatus('A presentation needs at least one slide.', 'error');
          return;
        }
        doc.slides.splice(selectedIndex, 1);
        compactCoordinates();
        renderAll(true);
      });

      function moveSelected(dh, dv) {
        const cur = doc.slides[selectedIndex];
        if (!cur) return;
        if (dv !== 0) {
          const stack = doc.slides.filter((s) => s.horizontalIndex === cur.horizontalIndex);
          const pos = stack.indexOf(cur);
          const target = stack[pos + dv];
          if (!target) return;
          const tmp = cur.verticalIndex;
          cur.verticalIndex = target.verticalIndex;
          target.verticalIndex = tmp;
        } else if (dh !== 0) {
          const targetH = cur.horizontalIndex + dh;
          if (targetH < 0) return;
          const targetStack = doc.slides.filter((s) => s.horizontalIndex === targetH);
          if (targetStack.length === 0) return;
          cur.horizontalIndex = targetH;
          cur.verticalIndex = targetStack.length;
        }
        compactCoordinates(cur);
        renderAll(true);
      }

      document.getElementById('btn-move-left').addEventListener('click', () => moveSelected(-1, 0));
      document.getElementById('btn-move-right').addEventListener('click', () => moveSelected(1, 0));
      document.getElementById('btn-move-up').addEventListener('click', () => moveSelected(0, -1));
      document.getElementById('btn-move-down').addEventListener('click', () => moveSelected(0, 1));

      function stepPreview(dir) {
        try {
          const r = previewFrame.contentWindow?.Reveal;
          if (r && typeof r[dir] === 'function') r[dir]();
        } catch {}
      }
      document.getElementById('btn-prev-left').addEventListener('click', () => stepPreview('left'));
      document.getElementById('btn-prev-right').addEventListener('click', () => stepPreview('right'));
      document.getElementById('btn-prev-up').addEventListener('click', () => stepPreview('up'));
      document.getElementById('btn-prev-down').addEventListener('click', () => stepPreview('down'));

      window.addEventListener('message', (ev) => {
        if (ev.data && ev.data.type === 'agora-preview-slidechanged') {
          const idx = doc.slides.findIndex((s) => s.horizontalIndex === ev.data.h && s.verticalIndex === ev.data.v);
          if (idx >= 0 && idx !== selectedIndex) {
            selectedIndex = idx;
            renderAll(false);
          }
        }
      });

      const imgInput = document.getElementById('slide-img-input');
      document.getElementById('btn-upload-img').addEventListener('click', () => imgInput.click());
      imgInput.addEventListener('change', async () => {
        const file = imgInput.files && imgInput.files[0];
        if (!file) return;
        setStatus('Uploading image...');
        try {
          const fd = new FormData();
          fd.append('file', file);
          const uploaded = await api('/presentations/' + encodeURIComponent(presentationId) + '/deck-assets', {
            method: 'POST',
            body: fd,
          });
          uploadedImages.push(uploaded);
          const cur = doc.slides[selectedIndex];
          const snippet = !cur || cur.format === 'markdown'
            ? '\\n![' + file.name + '](' + uploaded.relativePath + ')\\n'
            : '\\n<img src="' + uploaded.relativePath + '" alt="' + escHtml(file.name) + '" />\\n';
          insertAtCursor(snippet);
          renderInspector();
          setStatus('Uploaded ' + uploaded.filename, 'ok');
        } catch (err) {
          setStatus('Image upload failed: ' + err.message, 'error');
        } finally {
          imgInput.value = '';
        }
      });

      async function saveDeck() {
        setStatus('Saving...');
        try {
          const res = await api('/presentations/' + encodeURIComponent(presentationId) + '/editor', {
            method: 'PUT',
            body: JSON.stringify(doc),
          });
          doc = res.document;
          compactCoordinates(doc.slides[selectedIndex]);
          renderAll(true);
          setStatus('Saved (rev ' + (res.presentation?.revision || '') + ')', 'ok');
          return true;
        } catch (err) {
          setStatus('Save failed: ' + err.message, 'error');
          return false;
        }
      }

      document.getElementById('btn-save-deck').addEventListener('click', saveDeck);
      window.addEventListener('keydown', (e) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
          e.preventDefault();
          void saveDeck();
        }
      });

      async function loadEditorState() {
        setStatus('Loading deck...');
        try {
          const res = await api('/presentations/' + encodeURIComponent(presentationId) + '/editor');
          doc = res.document;
          uploadedImages = res.images || [];
          compactCoordinates();
          renderAll(true);
          setStatus('Loaded', 'ok');
        } catch (err) {
          setStatus(err.message, 'error');
        }
      }

      document.getElementById('btn-apply-token').addEventListener('click', () => {
        adminToken = (tokenEl.value || '').trim();
        void loadEditorState();
      });

      document.getElementById('btn-launch-session').addEventListener('click', async () => {
        if (!(await saveDeck())) return;
        try {
          const session = await api('/presentations/' + encodeURIComponent(presentationId) + '/sessions', {
            method: 'POST',
            body: JSON.stringify({ status: 'live' }),
          });
          window.location.assign(publicOrigin + '/projector/' + encodeURIComponent(session.id) + '?token=' + encodeURIComponent(session.presenterToken));
        } catch (err) {
          setStatus('Failed to start session: ' + err.message, 'error');
        }
      });

      void loadEditorState();
    </script>
  </body>
</html>`;
}
