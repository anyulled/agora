import type { Presentation, PresentationSession } from '@agora/contracts';

export function escapeHtml(str: string): string {
  return str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function serializeInlineJson(data: unknown): string {
  return JSON.stringify(data)
    .replaceAll('<', String.raw`\u003c`)
    .replaceAll('>', String.raw`\u003e`)
    .replaceAll('&', String.raw`\u0026`);
}

/**
 * Route: GET /
 * Unified landing & audience join page where attendees can enter a session code,
 * scan a QR code, or navigate to /admin.
 */
export function renderLandingPageShell(adminLoginHref: string): string {
  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Agora — Interactive Presentations</title>
    <meta name="description" content="Run interactive Reveal.js presentations with live Q&A, polls, word clouds, and an audience companion." />
    <style>
      :root {
        color-scheme: light;
        --background: #f9f7ef;
        --surface: #ffffff;
        --ink: #16172c;
        --muted: #44465c;
        --accent: #3223c6;
        --line: #c8c4d0;
        --stage: #271ca4;
        --lime: #e6fb8b;
        --lavender: #e7dfff;
        --mint: #d3f5e6;
        --peach: #ffe2cc;
        --button: #3223c6;
        --button-ink: #ffffff;
        font: 100%/1.55 system-ui, sans-serif;
      }
      * { box-sizing: border-box; }
      body { margin: 0; background: var(--background); color: var(--ink); }
      a { color: inherit; text-underline-offset: .22em; }
      :focus-visible { outline: 3px solid var(--accent); outline-offset: 4px; }
      h1, h2, h3, p, figure, dl, dd { margin: 0; }
      h1, h2 { line-height: 1.02; letter-spacing: -.055em; text-wrap: balance; }
      h1 { font-size: clamp(3.35rem, 7.6vw, 7.25rem); max-width: 10ch; font-weight: 850; }
      h2 { font-size: clamp(2.15rem, 4vw, 3.8rem); }
      .wrap { width: min(100% - clamp(2rem, 8vw, 8rem), 75rem); margin-inline: auto; }
      .skip { position: absolute; z-index: 1; inset: .5rem auto auto .5rem; padding: .6rem 1rem; background: var(--surface); }
      .skip:not(:focus) { clip-path: inset(50%); }
      .site-header { color: white; background: var(--stage); }
      .site-header .wrap, .site-footer .wrap, .closing {
        display: flex; align-items: center; justify-content: space-between; gap: .75rem 1.5rem; flex-wrap: wrap;
      }
      .site-header .wrap { min-height: 4.5rem; padding-block: .5rem; }
      .brand-logo { display: block; width: auto; height: 2rem; }
      .site-nav, .chapter-nav { display: flex; align-items: center; flex-wrap: wrap; gap: .5rem 1.25rem; }
      .site-nav a, .chapter-nav a, .site-footer a, .closing a {
        display: inline-flex; align-items: center; min-height: 44px;
      }
      .site-nav a, .chapter-nav a { text-decoration: none; }
      .site-nav a:hover, .chapter-nav a:hover { text-decoration: underline; }
      .admin { padding: .35rem .85rem; border: 1px solid #bcb3ff; border-radius: .55rem; }
      .admin:hover { background: #4135bb; }
      .site-header :focus-visible { outline-color: var(--lime); }
      .hero {
        display: grid; align-items: center; gap: clamp(2rem, 5vw, 5rem);
        padding-block: clamp(2.75rem, 6vw, 6rem);
      }
      .eyebrow {
        margin-bottom: .95rem; color: var(--accent); font-size: .78rem;
        font-weight: 750; letter-spacing: .14em; text-transform: uppercase;
      }
      h1 span { display: block; color: var(--accent); }
      .intro {
        margin: 1.25rem 0 1.75rem; max-width: 43ch; color: var(--muted);
        font-size: clamp(1.05rem, 1.6vw, 1.25rem);
      }
      .join { background: var(--surface); border: 1px solid var(--line); border-radius: .85rem; padding: clamp(1rem, 2vw, 1.4rem); box-shadow: .3rem .3rem 0 var(--lavender); }
      .join h2 { margin-bottom: .7rem; font-size: 1.2rem; letter-spacing: -.015em; }
      label { display: block; margin-bottom: .35rem; font-size: .95rem; }
      .form-row { display: flex; flex-wrap: wrap; gap: .6rem; }
      input, button { min-height: 3rem; padding: .55rem .85rem; border-radius: .5rem; font: inherit; }
      input { flex: 1 1 12rem; min-width: 0; color: var(--ink); background: var(--background); border: 1px solid #76748a; }
      input::placeholder { color: var(--muted); }
      button, .primary-link {
        color: var(--button-ink); background: var(--button); border: 1px solid transparent;
        font-weight: 750; cursor: pointer; border-radius: .5rem;
      }
      button:hover, .primary-link:hover { background: #221595; }
      .hint, .error-banner { margin-top: .6rem; font-size: .9rem; }
      .hint { color: var(--muted); }
      .error-banner { color: #a41839; }
      .hero-visual {
        position: relative; display: grid; align-items: end; isolation: isolate;
        min-height: 24rem; aspect-ratio: 1.05; border-radius: .9rem;
        background: repeating-radial-gradient(circle at 100% 0, transparent 0 23px, #5143d2 24px 25px), var(--stage);
        padding: clamp(.85rem, 2.5vw, 2rem);
      }
      .hero-image {
        position: absolute; inset: .85rem .85rem 2.6rem; width: calc(100% - 1.7rem);
        height: calc(100% - 3.45rem); object-fit: cover; z-index: -1;
        border-radius: .55rem;
      }
      .preview {
        margin-left: auto; width: min(100%, 20rem); padding: 1rem 1.15rem;
        background: var(--lime); border: 1px solid var(--ink); border-radius: .65rem;
        box-shadow: .3rem .3rem 0 var(--ink);
      }
      .preview .eyebrow { color: var(--ink); margin-bottom: .35rem; }
      .preview strong { display: block; font-size: 1.1rem; }
      .poll-options { display: grid; gap: .45rem; margin-top: .65rem; }
      .poll-choice {
        display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: .2rem .5rem;
        width: 100%; text-align: left; padding: .38rem .55rem;
      }
      .poll-bar {
        grid-column: 1 / -1; height: .3rem; border-radius: 1rem;
        background: linear-gradient(to right, currentColor var(--vote), #b8c482 var(--vote));
      }
      .demo-button {
        color: var(--ink); background: var(--surface); border-color: #76748a;
      }
      .demo-button:hover { background: var(--background); }
      .demo-button[aria-pressed="true"] { color: white; background: var(--stage); border-color: var(--stage); }
      .demo-status { min-height: 1.5em; margin-top: .45rem; font-size: .9rem; }
      .poll-jump { display: inline-flex; align-items: center; min-height: 44px; margin-block: .4rem; }
      .demo { margin-block: 1.55rem 2rem; }
      .demo h3 { font-size: clamp(1.55rem, 3vw, 2.2rem); letter-spacing: -.035em; }
      .demo > p { max-width: 62ch; }
      .demo-grid { display: grid; gap: .9rem; align-items: start; }
      .demo-panel { color: var(--ink); background: var(--surface); border-radius: .85rem; padding: clamp(1rem, 3vw, 1.5rem); }
      .demo-panel :focus-visible { outline-color: var(--accent); }
      .demo-panel h4 { margin: 0 0 .45rem; font-size: 1.25rem; }
      .reaction-buttons { display: flex; flex-wrap: wrap; gap: .45rem; margin-top: .75rem; }
      .question-list {
        list-style: none; padding: 0; margin: .8rem 0 0; max-height: 17rem; overflow: auto;
      }
      .question-list li {
        display: flex; align-items: center; justify-content: space-between;
        gap: .65rem; margin-top: .5rem; border-top: 1px solid var(--line); padding: .5rem 0;
      }
      .question-text { flex: 1; min-width: 0; overflow-wrap: anywhere; }
      .question-list button { flex-shrink: 0; }
      .showcase { color: white; background: var(--stage); padding-block: clamp(2.75rem, 6vw, 5rem); }
      .showcase :focus-visible { outline-color: var(--lime); }
      .chapter-nav { margin-block: 1rem 2rem; color: var(--lime); }
      .showcase-grid { display: grid; gap: .9rem; }
      .chapter {
        scroll-margin-top: 1rem; color: var(--ink); background: var(--lavender); border: 1px solid transparent;
        border-radius: 1rem; padding: clamp(1.15rem, 3vw, 2rem);
      }
      #present { background: var(--lime); }
      #participate { background: var(--mint); }
      #download { background: var(--peach); }
      .chapter:target { outline: 3px solid white; outline-offset: 3px; }
      .chapter .eyebrow { color: var(--ink); }
      .chapter h3 { font-size: clamp(1.5rem, 3vw, 2.15rem); line-height: 1.15; letter-spacing: -.035em; }
      .chapter dl { margin-top: 1.15rem; }
      .chapter dl div { padding-block: .75rem; border-top: 1px solid #16172c35; }
      .chapter dt { font-weight: 720; }
      .chapter dd { margin-top: .15rem; color: var(--muted); }
      .closing { padding-block: clamp(2.5rem, 5vw, 4.5rem); }
      .closing p { color: var(--muted); margin-top: .7rem; }
      .primary-link { padding: .55rem 1rem; text-decoration: none; }
      .site-footer { border-top: 1px solid var(--line); padding-block: 1rem; color: var(--muted); }
      @media (min-width: 45rem) {
        .showcase-grid, .demo-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      }
      @media (min-width: 57rem) {
        .hero { grid-template-columns: minmax(0, 1fr) minmax(0, 1.08fr); }
      }
      @media (max-width: 29rem) {
        .hero-visual { min-height: 21rem; }
        .form-row button { width: 100%; }
      }
    </style>
  </head>
  <body>
    <a class="skip" href="#main">Skip to content</a>
    <header class="site-header">
      <div class="wrap">
        <img class="brand-logo" src="/assets/agora-logo.svg" width="141" height="40" alt="Agora" />
        <nav class="site-nav" aria-label="Main">
          <a href="#features">Features</a>
          <a class="admin" href="${escapeHtml(adminLoginHref)}">Admin login</a>
        </nav>
      </div>
    </header>
    <main id="main" tabindex="-1">
      <section class="hero wrap" aria-labelledby="hero-title">
        <div>
          <p class="eyebrow">Interactive presentations</p>
          <h1 id="hero-title">Give the room <span>a voice.</span></h1>
          <p class="intro">Ask questions, send reactions, and vote from your phone while the presenter runs the show.</p>
          <section class="join" aria-labelledby="join-heading">
            <h2 id="join-heading">Join a Live Session</h2>
            <form id="join-form">
              <label for="session-code-input">Session code or join link</label>
              <div class="form-row">
                <input id="session-code-input" type="text" name="sessionCode" placeholder="e.g. sess-1234" required autocomplete="off" spellcheck="false" aria-describedby="join-hint join-error" />
                <button type="submit" id="btn-join-session">Join session</button>
              </div>
            </form>
            <p id="join-error" class="error-banner" role="alert" hidden></p>
            <p id="join-hint" class="hint">You can also scan the QR code on the projector. No account needed.</p>
          </section>
        </div>
        <figure class="hero-visual">
          <img
            class="hero-image"
            src="/assets/agora-hero.webp"
            width="1200"
            height="900"
            fetchpriority="high"
            alt="An audience watches a conference speaker while one attendee holds a phone."
          />
          <figcaption class="preview" id="sample-poll" tabindex="-1">
            <p class="eyebrow">Demo · Live poll</p>
            <strong id="poll-question">What should we explore next?</strong>
            <div class="poll-options" role="group" aria-labelledby="poll-question">
              <button class="demo-button poll-choice" type="button" aria-pressed="false" data-votes="17">
                <span>Live demo</span><span class="poll-percent">68%</span>
                <span class="poll-bar" style="--vote: 68%" aria-hidden="true"></span>
              </button>
              <button class="demo-button poll-choice" type="button" aria-pressed="false" data-votes="8">
                <span>Open Q&amp;A</span><span class="poll-percent">32%</span>
                <span class="poll-bar" style="--vote: 32%" aria-hidden="true"></span>
              </button>
            </div>
            <p class="demo-status" id="poll-status" role="status">Pick an option to vote.</p>
          </figcaption>
        </figure>
      </section>
      <section class="showcase" id="features" aria-labelledby="features-heading">
        <div class="wrap">
          <h2 id="features-heading">From first slide to follow-up.</h2>
          <nav class="chapter-nav" aria-label="Features">
            <a href="#prepare">Prepare</a>
            <a href="#present">Present</a>
            <a href="#participate">Participate</a>
            <a href="#download">Download</a>
          </nav>
          <section class="demo" aria-labelledby="demo-heading">
            <h3 id="demo-heading">Try it from your seat</h3>
            <p>These are sample interactions. Your votes, reactions, and questions stay on this page until you refresh.</p>
            <a class="poll-jump" href="#sample-poll">Try the sample poll ↑</a>
            <div class="demo-grid">
              <section class="demo-panel" aria-labelledby="reaction-heading">
                <h4 id="reaction-heading">Send a reaction</h4>
                <p>Show how the current slide is landing.</p>
                <div class="reaction-buttons">
                  <button class="demo-button" type="button" data-reaction="Thumbs up"><span aria-hidden="true">👍</span> Thumbs up <span class="reaction-count">0</span></button>
                  <button class="demo-button" type="button" data-reaction="Thinking"><span aria-hidden="true">🤔</span> Thinking <span class="reaction-count">0</span></button>
                  <button class="demo-button" type="button" data-reaction="Love"><span aria-hidden="true">❤️</span> Love <span class="reaction-count">0</span></button>
                  <button class="demo-button" type="button" data-reaction="Sleepy"><span aria-hidden="true">😴</span> Sleepy <span class="reaction-count">0</span></button>
                </div>
                <p class="demo-status" id="reaction-status" role="status"></p>
              </section>
              <section class="demo-panel" aria-labelledby="qa-demo-heading">
                <h4 id="qa-demo-heading">Try Q&amp;A</h4>
                <form id="qa-demo-form">
                  <label for="demo-question">Your question</label>
                  <div class="form-row">
                    <input id="demo-question" name="question" type="text" required maxlength="200" autocomplete="off" />
                    <button type="submit">Post question</button>
                  </div>
                </form>
                <p class="demo-status" id="qa-demo-status" role="status"></p>
                <ul class="question-list" id="demo-questions" aria-label="Demo questions">
                  <li>
                    <span class="question-text">Can I revisit slides during a talk?</span>
                    <button type="button" class="demo-button" aria-pressed="false">Upvote <span class="upvote-count">3</span></button>
                  </li>
                </ul>
                <template id="demo-question-row">
                  <li>
                    <span class="question-text"></span>
                    <button type="button" class="demo-button" aria-pressed="false">Upvote <span class="upvote-count">0</span></button>
                  </li>
                </template>
              </section>
            </div>
          </section>
          <div class="showcase-grid">
            <section class="chapter" id="prepare" aria-labelledby="prepare-heading">
              <p class="eyebrow">Prepare</p>
              <h3 id="prepare-heading">Build the deck</h3>
              <dl>
                <div><dt>Studio and Reveal.js</dt><dd>Create a deck in Studio or import a Reveal.js deck. Edit slides, apply your colors and logos, and publish at a shareable URL.</dd></div>
                <div><dt>Reusable presentations</dt><dd>Duplicate slides, branding, and settings into a fresh deck with its own sessions and audience data.</dd></div>
                <div><dt>Slide-level interactions</dt><dd>Author Q&amp;A slides, word clouds, and single-choice, multiple-choice, yes/no, or rating polls.</dd></div>
              </dl>
            </section>
            <section class="chapter" id="present" aria-labelledby="present-heading">
              <p class="eyebrow">Present</p>
              <h3 id="present-heading">Run the room</h3>
              <dl>
                <div><dt>Live sessions and projector</dt><dd>Launch the deck from Admin, share a join link or QR code, and use Reveal.js keyboard navigation to sync the room.</dd></div>
                <div><dt>Moderated questions on stage</dt><dd>Open ranked Q&amp;A, show a question with its original slide image when available, and mark it answered or dismiss it.</dd></div>
                <div><dt>Results and branching</dt><dd>Reveal poll results, display word clouds inline, and confirm suggested slide jumps based on how the audience voted.</dd></div>
                <div><dt>Reconnect and resume</dt><dd>Keep presenting through a backend interruption. Reconnecting restores the live session state.</dd></div>
              </dl>
            </section>
            <section class="chapter" id="participate" aria-labelledby="participate-heading">
              <p class="eyebrow">Participate</p>
              <h3 id="participate-heading">Make every seat count</h3>
              <dl>
                <div><dt>Follow and Solo</dt><dd>Follow the speaker’s current slide title and number, or switch to Solo to revisit revealed slides at your own pace.</dd></div>
                <div><dt>Questions and upvotes</dt><dd>Ask a question tied to a slide and upvote questions you want the speaker to answer.</dd></div>
                <div><dt>Reactions, polls, and word clouds</dt><dd>Send an emoji reaction, vote when a poll opens, or contribute a short response to a word cloud.</dd></div>
              </dl>
            </section>
            <section class="chapter" id="download" aria-labelledby="download-heading">
              <p class="eyebrow">Download</p>
              <h3 id="download-heading">Take the slides with you</h3>
              <dl>
                <div><dt>Individual slide images</dt><dd>Admins generate PNGs in the browser. Attendees can download available images for slides the speaker has revealed.</dd></div>
                <div><dt>Full presentation PDF</dt><dd>Admins can upload a PDF exported with Reveal.js. The speaker’s visit to the designated ending slide unlocks the current PDF, including skipped slides.</dd></div>
                <div><dt>Session controls and gated files</dt><dd>The presenter ends the session explicitly. Agora checks access before serving session downloads.</dd></div>
              </dl>
            </section>
          </div>
        </div>
      </section>
      <section class="closing wrap" aria-labelledby="closing-heading">
        <div>
          <h2 id="closing-heading">Hosting the next talk?</h2>
          <p>Prepare your deck and launch a live session from Admin.</p>
        </div>
        <a class="primary-link" href="${escapeHtml(adminLoginHref)}">Open Admin</a>
      </section>
    </main>
    <footer class="site-footer">
      <div class="wrap"><span>Agora</span><a href="#join-heading">Join a session</a></div>
    </footer>

    <script>
      const form = document.getElementById('join-form');
      const input = document.getElementById('session-code-input');
      const errorDiv = document.getElementById('join-error');

      form.addEventListener('submit', (e) => {
        e.preventDefault();
        errorDiv.hidden = true;
        let value = (input.value || '').trim();
        if (!value) {
          errorDiv.textContent = 'Please enter a valid session code.';
          errorDiv.hidden = false;
          return;
        }

        // Normalize if full URL or audience path was entered
        try {
          if (value.startsWith('http://') || value.startsWith('https://')) {
            const url = new URL(value);
            const segments = url.pathname.split('/').filter(Boolean);
            const audienceIdx = segments.indexOf('audience');
            if (audienceIdx !== -1 && segments[audienceIdx + 1]) {
              value = segments[audienceIdx + 1];
            } else if (segments.length > 0) {
              value = segments[segments.length - 1];
            }
          }
        } catch {
          // ignore parsing error
        }

        value = value.replace(/^\\/?audience\\//, '').replace(/^\\/+/, '').replace(/\\/+$/, '');
        if (!value) {
          errorDiv.textContent = 'Please enter a valid session code.';
          errorDiv.hidden = false;
          return;
        }

        window.location.href = '/audience/' + encodeURIComponent(value);
      });
      const pollChoices = [...document.querySelectorAll('.poll-choice')];
      const pollStatus = document.getElementById('poll-status');
      const sampleVoteTotal = pollChoices.reduce((total, choice) => total + Number(choice.dataset.votes), 0);
      for (const choice of pollChoices) {
        choice.addEventListener('click', () => {
          for (const option of pollChoices) {
            const selected = choice === option;
            const votes = Number(option.dataset.votes) + Number(selected);
            const share = Math.round(votes * 100 / (sampleVoteTotal + 1)) + '%';
            option.setAttribute('aria-pressed', String(selected));
            option.querySelector('.poll-percent').textContent = share;
            option.querySelector('.poll-bar').style.setProperty('--vote', share);
          }
          pollStatus.textContent = 'Your vote: ' + choice.firstElementChild.textContent + '. You can change it.';
        });
      }

      const reactionStatus = document.getElementById('reaction-status');
      for (const reaction of document.querySelectorAll('[data-reaction]')) {
        reaction.addEventListener('click', () => {
          const count = reaction.querySelector('.reaction-count');
          const total = Number(count.textContent) + 1;
          count.textContent = total;
          reactionStatus.textContent = reaction.dataset.reaction + ' sent. Total for this reaction: ' + total + '.';
        });
      }

      const questionForm = document.getElementById('qa-demo-form');
      const questionInput = document.getElementById('demo-question');
      const questionStatus = document.getElementById('qa-demo-status');
      const questions = document.getElementById('demo-questions');
      const questionTemplate = document.getElementById('demo-question-row');
      questionInput.addEventListener('input', () => questionInput.setCustomValidity(''));
      questionForm.addEventListener('submit', (event) => {
        event.preventDefault();
        const text = questionInput.value.trim();
        if (!text) {
          questionInput.setCustomValidity('Enter a question to post.');
          questionInput.reportValidity();
          return;
        }
        const question = questionTemplate.content.cloneNode(true);
        question.querySelector('.question-text').textContent = text;
        questions.prepend(question);
        questions.scrollTop = 0;
        questionForm.reset();
        questionStatus.textContent = 'Your question appeared in the demo.';
        questionInput.focus();
      });

      questions.addEventListener('click', (event) => {
        const button = event.target.closest('button');
        if (!button) return;
        const selected = button.getAttribute('aria-pressed') !== 'true';
        const count = button.querySelector('.upvote-count');
        const total = Number(count.textContent) + (selected ? 1 : -1);
        button.setAttribute('aria-pressed', String(selected));
        count.textContent = total;
        questionStatus.textContent = 'Upvote ' + (selected ? 'added' : 'removed') + '. Total upvotes: ' + total + '.';
      });
    </script>
  </body>
</html>`;
}

/**
 * Route: GET /admin
 * Admin presentation management dashboard (creation, listing, live session launcher, and deletion).
 */
export interface AdminPageShellOptions {
  localDevToken?: string;
  accessEmail?: string;
  accessLogoutUrl?: string;
  publicOrigin?: string;
}

function stripTrailingSlashes(raw: string | undefined): string {
  let out = (raw || '').trim();
  while (out.endsWith('/')) {
    out = out.slice(0, -1);
  }
  return out;
}

export function renderAdminPageShell(options?: AdminPageShellOptions): string {
  const safeLocalDevToken = JSON.stringify(options?.localDevToken ?? '');
  const accessEmail = options?.accessEmail?.trim() || '';
  const safeAccessEmail = JSON.stringify(accessEmail);
  const accessLogoutUrl = options?.accessLogoutUrl?.trim() || '';
  const publicOrigin = stripTrailingSlashes(options?.publicOrigin);
  const safePublicOrigin = JSON.stringify(publicOrigin);
  const portalHref = publicOrigin ? `${publicOrigin}/` : '/';
  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Agora Admin — Presentation Management</title>
    <style>
      :root {
        color-scheme: dark;
        --color-bg: #090d16;
        --color-surface: #131b2e;
        --color-surface-strong: #19233c;
        --color-border: #23314d;
        --color-text: #f8fafc;
        --color-muted: #94a3b8;
        --color-primary: #2563eb;
        --color-primary-hover: #1d4ed8;
        --color-danger: #ef4444;
        --color-danger-hover: #dc2626;
        --color-success: #10b981;
        font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        min-height: 100vh;
        background-color: var(--color-bg);
        color: var(--color-text);
        display: flex;
        flex-direction: column;
      }
      header {
        background: var(--color-surface);
        border-bottom: 1px solid var(--color-border);
        padding: 1rem 1.5rem;
        display: flex;
        justify-content: space-between;
        align-items: center;
        flex-wrap: wrap;
        gap: 0.75rem;
      }
      .header-title {
        font-size: 1.25rem;
        font-weight: 700;
        margin: 0;
      }
      .nav-link {
        color: #93c5fd;
        text-decoration: none;
        font-size: 0.95rem;
      }
      .nav-link:hover { text-decoration: underline; }
      main {
        max-width: 900px;
        width: 100%;
        margin: 1.5rem auto;
        padding: 0 1rem;
        display: flex;
        flex-direction: column;
        gap: 1.5rem;
      }
      .card {
        background: var(--color-surface);
        border: 1px solid var(--color-border);
        border-radius: 14px;
        padding: 1.5rem;
      }
      h2 {
        margin: 0 0 1rem;
        font-size: 1.15rem;
      }
      label {
        display: block;
        font-size: 0.9rem;
        font-weight: 600;
        margin-bottom: 0.35rem;
        color: var(--color-text);
      }
      input[type="text"],
      input[type="password"] {
        width: 100%;
        min-height: 44px;
        padding: 0.7rem 0.9rem;
        background: #090d16;
        border: 1px solid var(--color-border);
        border-radius: 8px;
        color: var(--color-text);
        font: inherit;
        font-size: 0.95rem;
        margin-bottom: 0.9rem;
      }
      input:focus-visible,
      button:focus-visible,
      a:focus-visible {
        outline: 2px solid #60a5fa;
        outline-offset: 2px;
      }
      button,
      a.btn-primary,
      a.btn-outline {
        min-height: 44px;
        padding: 0.65rem 1.2rem;
        border-radius: 8px;
        font: inherit;
        font-weight: 600;
        font-size: 0.95rem;
        cursor: pointer;
        border: 1px solid transparent;
        transition: background 0.15s ease-in-out;
      }
      .btn-primary { background: var(--color-primary); color: #fff; }
      .btn-primary:hover { background: var(--color-primary-hover); }
      .btn-danger { background: var(--color-danger); color: #fff; }
      .btn-danger:hover { background: var(--color-danger-hover); }
      .btn-outline { background: transparent; border-color: var(--color-border); color: var(--color-text); }
      .btn-outline:hover { background: var(--color-surface-strong); }
      .pres-card {
        background: var(--color-surface-strong);
        border: 1px solid var(--color-border);
        border-radius: 10px;
        padding: 1.25rem;
        margin-bottom: 1rem;
        display: flex;
        flex-direction: column;
        gap: 0.75rem;
      }
      .pres-header {
        display: flex;
        justify-content: space-between;
        align-items: baseline;
        flex-wrap: wrap;
        gap: 0.5rem;
      }
      .pres-title {
        font-size: 1.15rem;
        font-weight: 700;
        margin: 0;
      }
      .pres-meta {
        color: var(--color-muted);
        font-size: 0.85rem;
      }
      .pres-actions {
        display: flex;
        flex-wrap: wrap;
        gap: 0.5rem;
        margin-top: 0.25rem;
      }
      .dropzone {
        border: 2px dashed var(--color-border);
        border-radius: 10px;
        padding: 1.75rem 1.25rem;
        text-align: center;
        background: #090d16;
        cursor: pointer;
        transition: border-color 0.15s ease-in-out, background-color 0.15s ease-in-out;
        margin-bottom: 0.9rem;
      }
      .dropzone:hover, .dropzone.dragover {
        border-color: #60a5fa;
        background-color: rgba(37, 99, 235, 0.08);
      }
      .dropzone:focus-visible {
        outline: 2px solid #60a5fa;
        outline-offset: 2px;
      }
      .token-notice {
        font-size: 0.85rem;
        color: #fde047;
        margin-top: 0.4rem;
      }
      .status-banner {
        padding: 0.75rem 1rem;
        border-radius: 8px;
        margin-bottom: 1rem;
        font-size: 0.9rem;
      }
      .status-error {
        background: rgba(239, 68, 68, 0.2);
        border: 1px solid rgba(239, 68, 68, 0.4);
        color: #fca5a5;
      }
      .status-success {
        background: rgba(16, 185, 129, 0.2);
        border: 1px solid rgba(16, 185, 129, 0.4);
        color: #6ee7b7;
      }
    </style>
  </head>
  <body>
    <header>
      <h1 class="header-title">Agora Admin Console</h1>
      <a href="${escapeHtml(portalHref)}" class="nav-link">&larr; Attendee Portal</a>
    </header>

    <main>
      <div id="status-container" role="status" aria-live="polite"></div>


      <section class="card" aria-labelledby="token-heading">
        <h2 id="token-heading">Admin Authentication</h2>
        <p id="token-help-text" style="color: var(--color-muted); font-size: 0.9rem; margin-top: 0;">
          ${
            accessEmail
              ? `Signed in via Cloudflare Access as <strong style="color: #93c5fd;">${escapeHtml(accessEmail)}</strong>.${
                  accessLogoutUrl
                    ? ` <a href="${escapeHtml(accessLogoutUrl)}" style="color: #93c5fd; margin-left: 0.5rem;">Sign out</a>`
                    : ''
                }`
              : 'Admin tokens are kept for this browser tab session (sessionStorage) only.'
          }
        </p>
        <div id="manual-token-controls" style="display: ${accessEmail ? 'none' : 'flex'}; gap: 0.5rem; align-items: flex-end; flex-wrap: wrap;">
          <div style="flex: 1; min-width: 240px;">
            <label for="admin-token">Admin Bearer Token</label>
            <input id="admin-token" type="password" placeholder="Enter admin token..." autocomplete="off" style="margin-bottom: 0;" />
          </div>
          <button id="btn-save-token" type="button" class="btn-outline">Apply Token</button>
        </div>
      </section>

      <section class="card" aria-labelledby="upload-deck-heading">
        <h2 id="upload-deck-heading">Upload Reveal.js Deck (ZIP or HTML)</h2>
        <p style="color: var(--color-muted); font-size: 0.9rem; margin-top: 0;">
          Upload a Reveal.js presentation archive (.zip) or standalone HTML file. Slides, assets, and 2D navigation coordinates are automatically extracted.
        </p>
        <div id="dropzone" class="dropzone" tabindex="0" role="button" aria-label="Drop presentation files here or click to select">
          <input type="file" id="deck-file-input" accept=".zip,.html,.htm" style="display: none;" />
          <p style="margin: 0; font-weight: 600;">Drag &amp; drop ZIP or HTML deck here, or <span style="color: #60a5fa; text-decoration: underline;">browse files</span></p>
          <span style="display: block; margin-top: 0.35rem; color: var(--color-muted); font-size: 0.85rem;">Accepts .zip archives (with index.html, CSS, JS, images) or raw HTML decks</span>
        </div>
        <div id="file-info" style="margin-bottom: 0.75rem; color: #93c5fd; font-size: 0.9rem;" hidden></div>
        <div style="display: flex; gap: 0.5rem; flex-wrap: wrap;">
          <input id="upload-deck-title" type="text" placeholder="Optional title override..." style="flex: 1; min-width: 200px; margin-bottom: 0;" />
          <button id="btn-upload-deck" type="button" class="btn-primary" disabled>Upload &amp; Parse Deck</button>
        </div>
      </section>

      <section class="card" aria-labelledby="github-sync-heading">
        <h2 id="github-sync-heading">Import / Sync from GitHub</h2>
        <p style="color: var(--color-muted); font-size: 0.9rem; margin-top: 0;">
          Import or synchronize a presentation repository from GitHub. Agora fetches the repository archive, extracts slides and static assets, and maps 2D coordinates automatically.
        </p>
        <div style="display: grid; gap: 0.75rem;">
          <div>
            <label for="github-repo-url">GitHub Repository URL *</label>
            <input id="github-repo-url" type="text" placeholder="https://github.com/owner/repo" required style="margin-bottom: 0;" />
          </div>
          <div style="display: flex; gap: 0.5rem; flex-wrap: wrap;">
            <div style="flex: 1; min-width: 130px;">
              <label for="github-branch">Branch (optional)</label>
              <input id="github-branch" type="text" placeholder="main" style="margin-bottom: 0;" />
            </div>
            <div style="flex: 1; min-width: 130px;">
              <label for="github-root-folder">Subfolder (optional)</label>
              <input id="github-root-folder" type="text" placeholder="e.g. deck or slides" style="margin-bottom: 0;" />
            </div>
            <div style="flex: 2; min-width: 180px;">
              <label for="github-deck-title">Title Override (optional)</label>
              <input id="github-deck-title" type="text" placeholder="Optional title override" style="margin-bottom: 0;" />
            </div>
          </div>
          <div>
            <button id="btn-github-sync" type="button" class="btn-primary">Import / Sync Deck</button>
          </div>
        </div>
      </section>

      <section class="card" aria-labelledby="presentations-heading">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 1rem;">
          <h2 id="presentations-heading" style="margin: 0;">Presentations</h2>
          <button id="btn-refresh-pres" type="button" class="btn-outline" style="min-height: 38px; padding: 0.4rem 0.8rem;">Refresh</button>
        </div>
        <div id="presentations-list" aria-live="polite">
          <p style="color: var(--color-muted);">Loading presentations...</p>
        </div>
      </section>
    </main>

    <script>
      const tokenInput = document.getElementById('admin-token');
      const tokenHelpText = document.getElementById('token-help-text');
      const saveTokenBtn = document.getElementById('btn-save-token');
      const statusDiv = document.getElementById('status-container');
      const presList = document.getElementById('presentations-list');
      const localDevToken = ${safeLocalDevToken};
      const accessEmail = ${safeAccessEmail};
      const publicOrigin = ${safePublicOrigin};

      function normalizeAdminToken(raw) {
        const trimmed = (raw || '').trim();
        return /^Bearer\\s+/i.test(trimmed) ? trimmed.replace(/^Bearer\\s+/i, '').trim() : trimmed;
      }

      let storedToken = '';
      try {
        storedToken = normalizeAdminToken(sessionStorage.getItem('agora-admin-token') || '');
      } catch {}

      const queryToken = normalizeAdminToken(new URLSearchParams(window.location.search).get('token') || '');
      let adminToken = queryToken || storedToken || localDevToken || '';
      if (adminToken) {
        tokenInput.value = adminToken;
        try {
          sessionStorage.setItem('agora-admin-token', adminToken);
        } catch {}
      }
      if (localDevToken && !queryToken && !storedToken && tokenHelpText) {
        tokenHelpText.textContent = 'Local development admin session is active automatically. Enter a custom token below to override.';
      }

      function getActiveAdminToken() {
        return normalizeAdminToken(tokenInput.value) || adminToken;
      }

      tokenInput.addEventListener('input', () => {
        adminToken = normalizeAdminToken(tokenInput.value);
        try {
          if (adminToken) {
            sessionStorage.setItem('agora-admin-token', adminToken);
          } else {
            sessionStorage.removeItem('agora-admin-token');
          }
        } catch {}
      });

      function setStatus(msg, isError = false) {
        statusDiv.innerHTML = '<div class="status-banner ' + (isError ? 'status-error' : 'status-success') + '">' + msg + '</div>';
        if (isError && typeof statusDiv.scrollIntoView === 'function') {
          statusDiv.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
        if (!isError) {
          setTimeout(() => { statusDiv.innerHTML = ''; }, 4000);
        }
      }

      saveTokenBtn.addEventListener('click', () => {
        adminToken = normalizeAdminToken(tokenInput.value);
        tokenInput.value = adminToken;
        try {
          if (adminToken) {
            sessionStorage.setItem('agora-admin-token', adminToken);
          } else {
            sessionStorage.removeItem('agora-admin-token');
          }
        } catch {}
        setStatus(adminToken ? 'Admin token applied to session.' : 'Token cleared.');
        loadPresentations();
      });

      async function api(path, options = {}) {
        const headers = { 'Content-Type': 'application/json', ...options.headers };
        const token = getActiveAdminToken();
        if (!accessEmail && token) {
          headers['x-admin-token'] = token;
        }
        const res = await fetch('/api/v1' + path, { ...options, headers });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          const err = new Error(data.error || ('Request failed (' + res.status + ')'));
          err.status = res.status;
          throw err;
        }
        return data;
      }

      async function loadPresentations() {
        try {
          const list = await api('/presentations');
          if (!list || list.length === 0) {
            presList.innerHTML = '<p style="color: var(--color-muted);">No presentations found. Upload a deck or import one from GitHub above.</p>';
            return;
          }

          presList.innerHTML = list.map((p) => {
            const slideCount = p.slides ? p.slides.length : 0;
            const gitHubMeta = p.githubRepoUrl
              ? '<span class="pres-meta" style="color: #60a5fa; display: block; margin-top: 0.25rem;">GitHub: <a href="' + p.githubRepoUrl + '" target="_blank" rel="noopener" style="color: #93c5fd; text-decoration: underline;">' + p.githubRepoUrl.replace("https://github.com/", "").replace("http://github.com/", "") + '</a> (' + (p.githubBranch || 'main') + ')</span>'
              : '';
            const gitHubSyncBtn = p.githubRepoUrl
              ? '<button type="button" class="btn-outline btn-sync-github" data-id="' + p.id + '" data-url="' + p.githubRepoUrl + '" data-branch="' + (p.githubBranch || '') + '">Sync with GitHub</button>'
              : '';
            return '<div class="pres-card" data-id="' + p.id + '">' +
              '<div class="pres-header">' +
                '<h3 class="pres-title">' + (p.title || 'Untitled') + '</h3>' +
                '<span class="pres-meta">' + slideCount + ' slide' + (slideCount === 1 ? '' : 's') + ' &bull; rev ' + (p.revision || '1') + '</span>' +
              '</div>' +
              gitHubMeta +
              (p.description ? '<p style="margin: 0; color: var(--color-muted); font-size: 0.9rem;">' + p.description + '</p>' : '') +
              '<form class="pres-actions slug-form" data-id="' + encodeURIComponent(p.id) + '">' +
                '<label>Presentation slug (optional) <input name="slug" type="text" value="' + (p.slug || '') + '" maxlength="64" pattern="[a-z0-9]+(?:-[a-z0-9]+)*" placeholder="my-presentation" autocomplete="off" spellcheck="false" style="margin-bottom: 0;"></label>' +
                '<button type="submit" class="btn-outline">Save slug</button>' +
                '<span role="status" class="pres-meta"></span>' +
              '</form>' +
              '<div class="pres-actions">' +
                '<a href="/admin/editor/' + encodeURIComponent(p.id) + (!accessEmail && adminToken ? '?token=' + encodeURIComponent(adminToken) : '') + '" class="btn-primary" style="text-decoration: none; display: inline-flex; align-items: center; justify-content: center;">Edit in 2D Studio</a>' +
                '<a href="' + publicOrigin + (p.slug ? '/p/' + encodeURIComponent(p.slug) : '/deck/' + encodeURIComponent(p.id) + '/index.html') + '" target="_blank" rel="noopener" class="btn-outline" style="text-decoration: none; display: inline-flex; align-items: center; justify-content: center;">View Deck</a>' +
                gitHubSyncBtn +
                '<button type="button" class="btn-primary btn-launch" data-id="' + p.id + '">Start Live Session</button>' +
                '<button type="button" class="btn-danger btn-delete" data-id="' + p.id + '" data-title="' + (p.title || 'Untitled').replace(/"/g, '&quot;') + '">Delete</button>' +
              '</div>' +
            '</div>';
          }).join('');

          attachPresActions();
        } catch (err) {
          presList.innerHTML = '<p style="color: #fca5a5;">Failed to load: ' + err.message + '</p>';
        }
      }

      function attachPresActions() {
        document.querySelectorAll('.slug-form').forEach((form) => {
          form.addEventListener('submit', async (event) => {
            event.preventDefault();
            const button = form.querySelector('button');
            const status = form.querySelector('[role="status"]');
            button.disabled = true;
            status.textContent = 'Saving…';
            try {
              const slug = new FormData(form).get('slug');
              const updated = await api('/presentations/' + form.dataset.id + '/slug', {
                method: 'PATCH',
                body: JSON.stringify({ slug: slug || null }),
              });
              const deckLink = form.nextElementSibling.querySelector('a[target="_blank"]');
              deckLink.href = publicOrigin + (updated.slug
                ? '/p/' + encodeURIComponent(updated.slug)
                : '/deck/' + form.dataset.id + '/index.html');
              status.textContent = updated.slug ? 'Slug saved.' : 'Slug cleared.';
            } catch (error) {
              status.textContent = error.message;
            } finally {
              button.disabled = false;
            }
          });
        });
        document.querySelectorAll('.btn-launch').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const id = btn.getAttribute('data-id');
            const originalText = btn.textContent;
            btn.disabled = true;
            btn.textContent = 'Starting...';
            try {
              const session = await api('/presentations/' + encodeURIComponent(id) + '/sessions', {
                method: 'POST',
                body: JSON.stringify({ status: 'live' }),
              });
              window.location.assign(publicOrigin + '/projector/' + encodeURIComponent(session.id) + '?token=' + encodeURIComponent(session.presenterToken));
            } catch (err) {
              if (err.status === 401 || err.status === 403 || /unauthorized/i.test(err.message || '')) {
                setStatus('Admin token required to start a live session. Enter your Admin Bearer Token above and try again.', true);
                tokenInput.focus();
              } else {
                setStatus('Error starting session: ' + err.message, true);
              }
            } finally {
              btn.disabled = false;
              btn.textContent = originalText;
            }
          });
        });

        document.querySelectorAll('.btn-sync-github').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const id = btn.getAttribute('data-id');
            const repoUrl = btn.getAttribute('data-url');
            const branch = btn.getAttribute('data-branch') || undefined;
            btn.disabled = true;
            btn.textContent = 'Syncing...';
            try {
              const res = await api('/presentations/github-sync', {
                method: 'POST',
                body: JSON.stringify({ presentationId: id, repoUrl, branch }),
              });
              setStatus('Presentation synced with GitHub! Revision: ' + (res.presentation ? res.presentation.revision : 'updated'));
              loadPresentations();
            } catch (err) {
              btn.disabled = false;
              btn.textContent = 'Sync with GitHub';
              setStatus('GitHub sync failed: ' + err.message, true);
            }
          });
        });

        document.querySelectorAll('.btn-delete').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const id = btn.getAttribute('data-id');
            const title = btn.getAttribute('data-title');
            if (!confirm('Are you sure you want to delete "' + title + '"? This action cannot be undone.')) {
              return;
            }
            try {
              await api('/presentations/' + encodeURIComponent(id), {
                method: 'DELETE',
                headers: { 'x-confirm-destroy': 'true' },
              });
              setStatus('Presentation deleted.');
              loadPresentations();
            } catch (err) {
              setStatus('Error deleting presentation: ' + err.message, true);
            }
          });
        });
      }

      const dropzone = document.getElementById('dropzone');
      const fileInput = document.getElementById('deck-file-input');
      const fileInfo = document.getElementById('file-info');
      const uploadTitleInput = document.getElementById('upload-deck-title');
      const uploadBtn = document.getElementById('btn-upload-deck');
      let selectedDeckFile = null;

      function selectFile(file) {
        selectedDeckFile = file;
        fileInfo.hidden = false;
        fileInfo.textContent = 'Selected: ' + file.name + ' (' + Math.round(file.size / 1024) + ' KB)';
        uploadBtn.disabled = false;
      }

      dropzone.addEventListener('click', () => fileInput.click());
      dropzone.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          fileInput.click();
        }
      });
      dropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropzone.classList.add('dragover');
      });
      dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
      dropzone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropzone.classList.remove('dragover');
        if (e.dataTransfer && e.dataTransfer.files.length > 0) {
          selectFile(e.dataTransfer.files[0]);
        }
      });
      fileInput.addEventListener('change', () => {
        if (fileInput.files && fileInput.files.length > 0) {
          selectFile(fileInput.files[0]);
        }
      });

      uploadBtn.addEventListener('click', async () => {
        if (!selectedDeckFile) return;
        uploadBtn.disabled = true;
        uploadBtn.textContent = 'Uploading...';
        try {
          const fd = new FormData();
          fd.append('file', selectedDeckFile);
          const title = uploadTitleInput.value.trim();
          if (title) fd.append('title', title);

          const headers = {};
          const token = getActiveAdminToken();
          if (token) headers['x-admin-token'] = token;

          const res = await fetch('/api/v1/presentations/upload', {
            method: 'POST',
            headers,
            body: fd,
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            throw new Error(data.error || ('Upload failed (' + res.status + ')'));
          }
          setStatus('Deck uploaded! Parsed ' + (data.slides ? data.slides.length : 0) + ' slide(s).');
          selectedDeckFile = null;
          fileInput.value = '';
          fileInfo.hidden = true;
          uploadTitleInput.value = '';
          uploadBtn.textContent = 'Upload & Parse Deck';
          loadPresentations();
        } catch (err) {
          setStatus('Error uploading deck: ' + err.message, true);
          uploadBtn.disabled = false;
          uploadBtn.textContent = 'Upload & Parse Deck';
        }
      });

      const btnGitHubSync = document.getElementById('btn-github-sync');
      const gitHubRepoUrlInput = document.getElementById('github-repo-url');
      const gitHubBranchInput = document.getElementById('github-branch');
      const gitHubRootFolderInput = document.getElementById('github-root-folder');
      const gitHubTitleInput = document.getElementById('github-deck-title');

      btnGitHubSync.addEventListener('click', async () => {
        const repoUrl = gitHubRepoUrlInput.value.trim();
        if (!repoUrl) {
          setStatus('Please enter a GitHub repository URL.', true);
          return;
        }
        const branch = gitHubBranchInput.value.trim() || undefined;
        const rootFolder = gitHubRootFolderInput.value.trim() || undefined;
        const presentationTitle = gitHubTitleInput.value.trim() || undefined;

        btnGitHubSync.disabled = true;
        btnGitHubSync.textContent = 'Importing from GitHub...';
        try {
          const res = await api('/presentations/github-sync', {
            method: 'POST',
            body: JSON.stringify({ repoUrl, branch, rootFolder, presentationTitle }),
          });
          setStatus('Imported from GitHub! Parsed ' + (res.slides ? res.slides.length : 0) + ' slide(s).');
          gitHubRepoUrlInput.value = '';
          gitHubBranchInput.value = '';
          gitHubRootFolderInput.value = '';
          gitHubTitleInput.value = '';
          loadPresentations();
        } catch (err) {
          setStatus('GitHub sync failed: ' + err.message, true);
        } finally {
          btnGitHubSync.disabled = false;
          btnGitHubSync.textContent = 'Import / Sync Deck';
        }
      });

      document.getElementById('btn-refresh-pres').addEventListener('click', loadPresentations);
      loadPresentations();
    </script>
  </body>
</html>`;
}

/**
 * Route: GET /audience/:sessionId
 * Mobile audience companion page (connecting to WebSocket /api/v1/sessions/:id/ws
 * with attendee reactions, questions, and polls).
 */
export function renderAudienceSessionNotFoundPage(): string {
  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Session not found | Agora</title>
    <style>
      body {
        margin: 0;
        background: #090d16;
        color: #f8fafc;
        color-scheme: dark;
        font: 1rem/1.6 system-ui, sans-serif;
      }
      main { max-width: 34rem; margin-inline: auto; padding: clamp(2rem, 12vh, 7rem) 1.5rem; }
      h1 { margin: 0; font-size: clamp(2rem, 6vw, 3rem); line-height: 1.1; }
      p { margin: 1rem 0 1.5rem; color: #aab8cf; }
      a {
        display: inline-flex;
        align-items: center;
        min-height: 44px;
        padding-inline: 1rem;
        border-radius: .55rem;
        background: #2563eb;
        color: white;
        font-weight: 700;
        text-underline-offset: .2em;
      }
      a:hover { background: #1d4ed8; }
      a:focus-visible { outline: 3px solid #a9c5ff; outline-offset: 3px; }
    </style>
  </head>
  <body>
    <main>
      <h1>Session not found</h1>
      <p>Check your session code or scan the QR code shown by the presenter.</p>
      <a href="/">Join a live session</a>
    </main>
  </body>
</html>`;
}

export function renderAudiencePageShell(sessionId: string): string {
  const safeSessionId = serializeInlineJson(sessionId);
  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Agora Audience Companion</title>
    <style>
      :root {
        color-scheme: dark;
        --color-bg: #090d16;
        --color-surface: #131b2e;
        --color-surface-hover: #1b2640;
        --color-border: #23314d;
        --color-text: #f8fafc;
        --color-muted: #94a3b8;
        --color-primary: #2563eb;
        --color-primary-hover: #1d4ed8;
        --color-danger: #ef4444;
        --color-success: #10b981;
        font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        min-height: 100vh;
        background-color: var(--color-bg);
        color: var(--color-text);
        display: flex;
        flex-direction: column;
      }
      header {
        background: var(--color-surface);
        border-bottom: 1px solid var(--color-border);
        padding: 0.75rem 1rem;
        display: flex;
        justify-content: space-between;
        align-items: center;
        position: sticky;
        top: 0;
        z-index: 20;
        backdrop-filter: blur(8px);
      }
      .brand {
        font-size: 1.1rem;
        font-weight: 700;
        margin: 0;
      }
      .status-badge {
        display: inline-flex;
        align-items: center;
        gap: 0.4rem;
        font-size: 0.85rem;
        color: var(--color-muted);
      }
      .status-pill {
        width: 10px;
        height: 10px;
        border-radius: 999px;
        background: var(--color-danger);
      }
      .status-pill[data-connected="true"] {
        background: var(--color-success);
      }
      main {
        max-width: 600px;
        width: 100%;
        margin: 0 auto;
        padding: 1rem;
        display: flex;
        flex-direction: column;
        gap: 1.25rem;
        flex: 1;
      }
      .card {
        background: var(--color-surface);
        border: 1px solid var(--color-border);
        border-radius: 14px;
        padding: 1.25rem;
      }
      h2 {
        margin: 0 0 0.75rem;
        font-size: 1.1rem;
      }
      label {
        display: block;
        font-size: 0.9rem;
        font-weight: 600;
        margin-bottom: 0.35rem;
      }
      input[type="text"],
      textarea {
        width: 100%;
        min-height: 44px;
        padding: 0.7rem 0.9rem;
        background: #090d16;
        border: 1px solid var(--color-border);
        border-radius: 8px;
        color: var(--color-text);
        font: inherit;
        font-size: 1rem;
        margin-bottom: 0.75rem;
      }
      textarea {
        min-height: 80px;
        resize: vertical;
      }
      input:focus-visible,
      textarea:focus-visible,
      button:focus-visible {
        outline: 2px solid #60a5fa;
        outline-offset: 2px;
      }
      button {
        min-height: 44px;
        padding: 0.65rem 1.2rem;
        border-radius: 8px;
        font: inherit;
        font-weight: 600;
        cursor: pointer;
        border: 1px solid transparent;
        transition: transform 0.1s ease;
      }
      button:active {
        transform: scale(0.98);
      }
      .btn-primary {
        background: var(--color-primary);
        color: #ffffff;
      }
      .btn-primary:hover {
        background: var(--color-primary-hover);
      }
      .btn-outline {
        background: transparent;
        border-color: var(--color-border);
        color: var(--color-text);
      }
      .slide-display {
        text-align: center;
        padding: 1.5rem 1rem;
        background: radial-gradient(circle at top, #1c2742 0%, #131b2e 80%);
        border: 1px solid var(--color-border);
        border-radius: 12px;
      }
      .slide-title {
        font-size: 1.5rem;
        font-weight: 700;
        margin: 0 0 0.5rem;
        line-height: 1.2;
      }
      .slide-meta {
        font-size: 0.85rem;
        color: var(--color-muted);
        margin: 0;
      }
      .reactions-grid {
        display: grid;
        grid-template-columns: repeat(4, 1fr);
        gap: 0.6rem;
      }
      .reaction-btn {
        min-height: 52px;
        font-size: 1.6rem;
        background: var(--color-surface-hover);
        border: 1px solid var(--color-border);
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        border-radius: 10px;
      }
      .reaction-label {
        font-size: 0.7rem;
        color: var(--color-muted);
        margin-top: 0.2rem;
      }
      .qa-footer {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 0.5rem;
      }
      .char-counter {
        font-size: 0.8rem;
        color: var(--color-muted);
      }
      .question-item {
        background: rgba(9, 13, 22, 0.7);
        border: 1px solid var(--color-border);
        border-radius: 10px;
        padding: 0.85rem 1rem;
        margin-top: 0.6rem;
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 0.75rem;
      }
      .question-text {
        font-size: 0.95rem;
        margin: 0 0 0.25rem;
        line-height: 1.35;
      }
      .question-author {
        font-size: 0.75rem;
        color: var(--color-muted);
      }
      .upvote-btn {
        min-height: 44px;
        min-width: 48px;
        padding: 0.4rem 0.6rem;
        background: rgba(35, 49, 77, 0.5);
        border: 1px solid var(--color-border);
        color: var(--color-text);
        border-radius: 8px;
        font-size: 0.85rem;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
      }
      .poll-choice-btn {
        width: 100%;
        min-height: 44px;
        padding: 0.75rem 1rem;
        margin-top: 0.5rem;
        text-align: left;
        background: var(--color-surface-hover);
        border: 1px solid var(--color-border);
        color: var(--color-text);
        border-radius: 8px;
      }
      .poll-choice-btn:hover {
        border-color: #60a5fa;
      }
      .poll-bar {
        background: #23314d;
        height: 8px;
        border-radius: 999px;
        overflow: hidden;
        margin-top: 0.35rem;
      }
      .poll-bar-fill {
        background: #3b82f6;
        height: 100%;
      }
      .rating-scale-row {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(40px, 1fr));
        gap: 0.45rem;
        margin-top: 0.5rem;
      }
      .rating-btn {
        min-height: 44px;
        background: var(--color-surface-hover);
        border: 1px solid var(--color-border);
        color: var(--color-text);
        border-radius: 8px;
        font-weight: 700;
        padding: 0.4rem;
      }
      .rating-btn:hover {
        border-color: #60a5fa;
      }
      .rating-labels {
        display: flex;
        justify-content: space-between;
        font-size: 0.75rem;
        color: var(--color-muted);
        margin-top: 0.35rem;
      }
      .rating-avg-badge {
        display: inline-block;
        padding: 0.2rem 0.6rem;
        border-radius: 999px;
        background: rgba(59, 130, 246, 0.2);
        color: #93c5fd;
        font-size: 0.85rem;
        font-weight: 700;
        margin-bottom: 0.5rem;
      }
      .poll-checkbox-row {
        display: flex;
        align-items: center;
        gap: 0.5rem;
        padding: 0.5rem 0.65rem;
        margin-top: 0.4rem;
        background: var(--color-surface-hover);
        border: 1px solid var(--color-border);
        border-radius: 8px;
        font-size: 0.9rem;
      }
      .wc-chips {
        display: flex;
        flex-wrap: wrap;
        gap: 0.45rem;
        margin-top: 0.75rem;
      }
      .wc-chip {
        padding: 0.3rem 0.65rem;
        border-radius: 999px;
        background: rgba(59, 130, 246, 0.16);
        border: 1px solid rgba(59, 130, 246, 0.35);
        font-size: 0.85rem;
      }
      .alert {
        padding: 0.75rem;
        border-radius: 8px;
        font-size: 0.875rem;
      }
      .alert-error {
        background: rgba(239, 68, 68, 0.2);
        border: 1px solid rgba(239, 68, 68, 0.4);
        color: #fca5a5;
      }
    </style>
  </head>
  <body>
    <header>
      <h1 class="brand">Agora Audience</h1>
      <div class="status-badge">
        <span id="status-pill" class="status-pill" data-connected="false"></span>
        <span id="status-text">Connecting</span>
      </div>
    </header>

    <main>
      <div id="join-card" class="card" aria-labelledby="join-sec-heading">
        <h2 id="join-sec-heading">Join Live Session</h2>
        <form id="attendee-join-form">
          <label for="attendee-name">Display Name (optional)</label>
          <input id="attendee-name" type="text" placeholder="e.g. Robin" maxlength="50" autocomplete="name" />
          <button type="submit" class="btn-primary" id="btn-submit-join">Join Presentation</button>
        </form>
      </div>

      <div id="interactive-card" class="card" style="display: none;">
        <div class="slide-display">
          <h2 id="current-slide-title" class="slide-title">Waiting for presenter...</h2>
          <p id="current-slide-meta" class="slide-meta">Slide - / -</p>
        </div>

        <section aria-labelledby="reactions-heading" style="margin-top: 1.25rem;">
          <h2 id="reactions-heading" style="font-size: 1rem;">Send Reaction</h2>
          <div class="reactions-grid">
            <button type="button" class="reaction-btn" data-reaction="👍" aria-label="Thumbs Up">
              👍<span class="reaction-label">Like</span>
            </button>
            <button type="button" class="reaction-btn" data-reaction="🤔" aria-label="Thinking">
              🤔<span class="reaction-label">Hmm</span>
            </button>
            <button type="button" class="reaction-btn" data-reaction="❤️" aria-label="Love">
              ❤️<span class="reaction-label">Clap</span>
            </button>
            <button type="button" class="reaction-btn" data-reaction="😴" aria-label="Tired">
              😴<span class="reaction-label">Lost</span>
            </button>
          </div>
        </section>

        <section id="polls-section" aria-labelledby="polls-heading" style="margin-top: 1.5rem;">
          <h2 id="polls-heading" style="font-size: 1rem;">Active Polls</h2>
          <div id="polls-container" aria-live="polite">
            <p style="color: var(--color-muted); font-size: 0.9rem;">No open polls on this slide.</p>
          </div>
        </section>

        <section id="wordcloud-section" aria-labelledby="wc-heading" style="margin-top: 1.5rem;">
          <h2 id="wc-heading" style="font-size: 1rem;">Word Cloud</h2>
          <div id="wordclouds-container" aria-live="polite">
            <p style="color: var(--color-muted); font-size: 0.9rem;">No active word clouds on this slide.</p>
          </div>
        </section>

        <section aria-labelledby="qa-heading" style="margin-top: 1.5rem;">
          <h2 id="qa-heading" style="font-size: 1rem;">Ask a Question</h2>
          <form id="qa-form">
            <label for="qa-content" class="sr-only" style="position: absolute; width: 1px; height: 1px; overflow: hidden;">Your question</label>
            <textarea id="qa-content" maxlength="280" placeholder="Type a question for the presenter..."></textarea>
            <div class="qa-footer">
              <span id="qa-counter" class="char-counter">0 / 280</span>
              <button type="submit" class="btn-primary" id="btn-submit-qa">Ask</button>
            </div>
          </form>
          <div id="questions-list" aria-live="polite" style="margin-top: 1rem;"></div>
        </section>
      </div>
    </main>

    <script>
      const sessionId = ${safeSessionId};
      let participantToken = '';
      try {
        participantToken = sessionStorage.getItem('agora-participant-token-' + sessionId) || '';
      } catch {}
      let currentSlideId = '';
      let ws = null;
      let retryCount = 0;
      let pollTimer = null;

      const statusPill = document.getElementById('status-pill');
      const statusText = document.getElementById('status-text');
      const joinCard = document.getElementById('join-card');
      const interactiveCard = document.getElementById('interactive-card');
      const slideTitle = document.getElementById('current-slide-title');
      const slideMeta = document.getElementById('current-slide-meta');
      const pollsContainer = document.getElementById('polls-container');
      const wordcloudsContainer = document.getElementById('wordclouds-container');
      const questionsList = document.getElementById('questions-list');
      const qaInput = document.getElementById('qa-content');
      const qaCounter = document.getElementById('qa-counter');

      function esc(str) {
        return String(str ?? '')
          .replaceAll('&', '&amp;')
          .replaceAll('<', '&lt;')
          .replaceAll('>', '&gt;')
          .replaceAll('"', '&quot;')
          .replaceAll("'", '&#39;');
      }

      try {
        const stored = sessionStorage.getItem('agora-participant-token-' + sessionId);
        if (stored) participantToken = stored;
      } catch {}

      function updateConnectionStatus(connected) {
        statusPill.dataset.connected = connected ? 'true' : 'false';
        statusText.textContent = connected ? 'Live' : 'Reconnecting';
      }

      async function api(path, options = {}) {
        const headers = { 'Content-Type': 'application/json', ...options.headers };
        if (participantToken) headers['x-participant-token'] = participantToken;
        const res = await fetch('/api/v1' + path, { ...options, headers });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
        return data;
      }

      async function refreshState() {
        try {
          const data = await api('/sessions/' + encodeURIComponent(sessionId));
          if (!data || !data.session) return;

          currentSlideId = data.session.currentSlideId;
          const slides = data.slides || [];
          const idx = slides.findIndex((s) => s.id === currentSlideId);
          const currentSlide = slides[idx];

          if (currentSlide) {
            slideTitle.textContent = currentSlide.title || 'Slide';
            slideMeta.textContent = 'Slide ' + (idx + 1) + ' of ' + slides.length;
          } else {
            slideTitle.textContent = data.session.status === 'completed' ? 'Presentation Ended' : 'Waiting for presenter...';
            slideMeta.textContent = data.session.status;
          }

          document.getElementById('qa-heading').textContent =
            currentSlide?.isQaSlide && data.session.status === 'live' ? 'Live Q&A' : 'Ask a Question';

          const revealedIds = Array.isArray(data.session.revealedSlideIds) ? data.session.revealedSlideIds : [];
          renderPolls(data.activePolls || []);
          renderWordClouds(data.activeWordClouds || [], revealedIds, slides);
          renderQuestions(data.questions || []);
        } catch {
          // ignore transient background fetch errors
        }
      }

      async function castPollVote(pollId, selectedOptionIds) {
        await api('/sessions/' + encodeURIComponent(sessionId) + '/polls/' + encodeURIComponent(pollId) + '/vote', {
          method: 'POST',
          body: JSON.stringify({ selectedOptionIds }),
        });
        try {
          sessionStorage.setItem('agora-voted-' + sessionId + '-' + pollId, '1');
        } catch {}
        await refreshState();
      }

      function hasVotedLocally(pollId) {
        try {
          return Boolean(sessionStorage.getItem('agora-voted-' + sessionId + '-' + pollId));
        } catch {
          return false;
        }
      }

      function renderPolls(polls) {
        const slidePolls = polls.filter((p) => p.slideId === currentSlideId && p.status !== 'draft');
        document.getElementById('polls-section').hidden = slidePolls.length === 0;
        if (slidePolls.length === 0) {
          pollsContainer.innerHTML = '<p style="color: var(--color-muted); font-size: 0.9rem;">No active polls on this slide.</p>';
          return;
        }

        pollsContainer.innerHTML = slidePolls.map((poll) => {
          const total = poll.totalResponses || 0;
          const isClosed = poll.status === 'closed';
          const isRevealed = poll.resultsRevealed;
          const voted = hasVotedLocally(poll.pollId);
          const isRating = poll.type === 'rating';
          const isMultiple = poll.type === 'multiple' || poll.type === 'multiple-choice';

          let html = '<div style="margin-bottom: 1rem; padding: 0.75rem; background: rgba(9,13,22,0.7); border-radius: 8px;">' +
            '<p style="font-weight: 600; margin: 0 0 0.5rem;">' + esc(poll.question) + (isClosed ? ' (Closed)' : '') + '</p>';

          if (isRevealed) {
            if (isRating && typeof poll.averageRating === 'number') {
              const scaleMax = (poll.ratingScale && poll.ratingScale.max) || (poll.options ? poll.options.length : 5);
              html += '<span class="rating-avg-badge">&#9733; Average: ' + poll.averageRating + ' / ' + scaleMax + ' (' + total + ' votes)</span>';
            }
            (poll.options || []).forEach((opt) => {
              const count = (poll.countsByOptionId && poll.countsByOptionId[opt.id]) || 0;
              const pct = total > 0 ? Math.round((count / total) * 100) : 0;
              html += '<div style="margin-top: 0.5rem; font-size: 0.85rem;">' +
                '<div style="display: flex; justify-content: space-between;">' +
                  '<span>' + esc(opt.label || opt.id) + '</span><span>' + count + ' (' + pct + '%)</span>' +
                '</div>' +
                '<div class="poll-bar"><div class="poll-bar-fill" style="width: ' + pct + '%;"></div></div>' +
              '</div>';
            });
            if (isClosed || voted || !String(poll.pollId).startsWith('deck-poll-')) return html + '</div>';
          }
          if (isClosed) {
            html += '<p>Voting has closed. Results are hidden.</p>';
          } else if (voted) {
            html += '<p style="color: var(--color-muted); font-size: 0.85rem; margin: 0;">Vote recorded — waiting for results.</p>';
          } else if (isRating) {
            html += '<div class="rating-scale-row">' +
              (poll.options || []).map((opt) =>
                '<button type="button" class="rating-btn" data-poll-id="' + esc(poll.pollId) + '" data-option-id="' + esc(opt.id) + '">' + esc(opt.id) + '</button>'
              ).join('') +
            '</div>';
            if (poll.ratingScale && (poll.ratingScale.minLabel || poll.ratingScale.maxLabel)) {
              html += '<div class="rating-labels"><span>' + esc(poll.ratingScale.minLabel || '') + '</span><span>' + esc(poll.ratingScale.maxLabel || '') + '</span></div>';
            }
          } else if (isMultiple) {
            html += '<form class="multi-poll-form" data-poll-id="' + esc(poll.pollId) + '">' +
              (poll.options || []).map((opt) =>
                '<label class="poll-checkbox-row"><input type="checkbox" value="' + esc(opt.id) + '" /> <span>' + esc(opt.label || opt.id) + '</span></label>'
              ).join('') +
              '<button type="submit" class="btn-primary" style="margin-top: 0.6rem;">Submit Vote</button></form>';
          } else {
            (poll.options || []).forEach((opt) => {
              html += '<button type="button" class="poll-choice-btn" data-poll-id="' + esc(poll.pollId) + '" data-option-id="' + esc(opt.id) + '">' +
                esc(opt.label || opt.id) +
              '</button>';
            });
          }

          html += '</div>';
          return html;
        }).join('');

        pollsContainer.querySelectorAll('.poll-choice-btn, .rating-btn').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const pollId = btn.getAttribute('data-poll-id');
            const optionId = btn.getAttribute('data-option-id');
            try {
              await castPollVote(pollId, [optionId]);
            } catch (err) {
              alert(err.message);
            }
          });
        });

        pollsContainer.querySelectorAll('.multi-poll-form').forEach((form) => {
          form.addEventListener('submit', async (e) => {
            e.preventDefault();
            const pollId = form.getAttribute('data-poll-id');
            const checked = Array.from(form.querySelectorAll('input[type="checkbox"]:checked')).map((el) => el.value);
            if (checked.length === 0) {
              alert('Select at least one option.');
              return;
            }
            try {
              await castPollVote(pollId, checked);
            } catch (err) {
              alert(err.message);
            }
          });
        });
      }

      function renderWordClouds(wordClouds, revealedIds, slides) {
        const revealedSet = new Set(Array.isArray(revealedIds) ? revealedIds : []);
        const slideTitleMap = new Map((slides || []).map((s) => [s.id, s.title]));
        const visibleWcs = wordClouds
          .filter((wc) => {
            const isRevealed = wc.slideId === currentSlideId || revealedSet.has(wc.slideId);
            if (!isRevealed) return false;
            return wc.status === 'open' || (wc.terms && wc.terms.length > 0);
          })
          .sort((a, b) => {
            if (a.slideId === currentSlideId && b.slideId !== currentSlideId) return -1;
            if (b.slideId === currentSlideId && a.slideId !== currentSlideId) return 1;
            return 0;
          });
        document.getElementById('wordcloud-section').hidden = visibleWcs.length === 0;
        if (visibleWcs.length === 0) {
          wordcloudsContainer.innerHTML = '<p style="color: var(--color-muted); font-size: 0.9rem;">No active word clouds on revealed slides yet.</p>';
          return;
        }
        wordcloudsContainer.innerHTML = visibleWcs.map((wc) => {
          const chips = (wc.terms || []).slice(0, 12).map((t) =>
            '<span class="wc-chip">' + esc(t.term) + ' <strong>(' + t.count + ')</strong></span>'
          ).join('');
          const slideLabel = slideTitleMap.get(wc.slideId) || wc.slideId;
          const isCurrent = wc.slideId === currentSlideId;
          const isClosed = wc.status !== 'open';
          const badge = isCurrent ? 'Current Slide' : esc(slideLabel);
          return '<div style="margin-bottom: 0.75rem; padding: 0.75rem; background: rgba(9,13,22,0.7); border-radius: 8px;">' +
            '<div style="display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; margin-bottom: 0.35rem; flex-wrap: wrap;">' +
              '<span style="font-size: 0.75rem; color: #93c5fd; font-weight: 600;">' + badge + '</span>' +
              (isClosed ? '<span style="font-size: 0.75rem; color: var(--color-muted);">Closed</span>' : '') +
            '</div>' +
            '<p style="font-weight: 600; margin: 0 0 0.5rem;">' + esc(wc.prompt || 'Share a word') + '</p>' +
            (isClosed
              ? ''
              : '<form class="wc-submit-form" data-prompt-id="' + esc(wc.promptId) + '" style="display: flex; gap: 0.5rem;">' +
                  '<input type="text" maxlength="60" placeholder="Enter a word or short phrase..." required style="margin-bottom: 0; flex: 1;" />' +
                  '<button type="submit" class="btn-primary" style="width: auto; padding: 0 1rem;">Send</button>' +
                '</form>') +
            (chips ? '<div class="wc-chips">' + chips + '</div>' : '') +
          '</div>';
        }).join('');

        wordcloudsContainer.querySelectorAll('.wc-submit-form').forEach((form) => {
          form.addEventListener('submit', async (e) => {
            e.preventDefault();
            const promptId = form.getAttribute('data-prompt-id');
            const input = form.querySelector('input');
            const term = input ? input.value.trim() : '';
            if (!term) return;
            try {
              await api('/sessions/' + encodeURIComponent(sessionId) + '/wordclouds/' + encodeURIComponent(promptId) + '/submit', {
                method: 'POST',
                body: JSON.stringify({ term }),
              });
              if (input) input.value = '';
              await refreshState();
            } catch (err) {
              alert(err.message);
            }
          });
        });
      }

      function renderQuestions(questions) {
        const slideQuestions = questions.filter((q) => q.slideId === currentSlideId);
        if (slideQuestions.length === 0) {
          questionsList.innerHTML = '<p style="color: var(--color-muted); font-size: 0.85rem;">No questions asked yet for this slide.</p>';
          return;
        }

        questionsList.innerHTML = slideQuestions.map((q) => {
          return '<div class="question-item">' +
            '<div>' +
              '<p class="question-text">' + esc(q.content) + '</p>' +
              '<span class="question-author">' + esc(q.participantName || 'Anonymous') + '</span>' +
            '</div>' +
            '<button type="button" class="upvote-btn" data-qid="' + esc(q.id) + '">' +
              '&and; <span>' + (q.upvotes || 0) + '</span>' +
            '</button>' +
          '</div>';
        }).join('');

        questionsList.querySelectorAll('.upvote-btn').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const qid = btn.getAttribute('data-qid');
            try {
              await api('/sessions/' + encodeURIComponent(sessionId) + '/questions/' + encodeURIComponent(qid) + '/upvote', {
                method: 'POST',
              });
              refreshState();
            } catch (err) {
              alert(err.message);
            }
          });
        });
      }

      function connectWs() {
        if (!participantToken) return;
        const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const url = proto + '//' + window.location.host + '/api/v1/sessions/' + encodeURIComponent(sessionId) + '/ws?token=' + encodeURIComponent(participantToken);

        ws = new WebSocket(url);
        ws.addEventListener('open', () => {
          retryCount = 0;
          updateConnectionStatus(true);
        });
        ws.addEventListener('message', () => {
          refreshState();
        });
        ws.addEventListener('close', () => {
          updateConnectionStatus(false);
          const delay = Math.min(1000 * Math.pow(2, retryCount), 10000);
          retryCount += 1;
          setTimeout(connectWs, delay);
        });
      }

      // Handle Reactions
      document.querySelectorAll('.reaction-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          if (!currentSlideId) return;
          const reaction = btn.getAttribute('data-reaction');
          try {
            await api('/sessions/' + encodeURIComponent(sessionId) + '/reactions', {
              method: 'POST',
              body: JSON.stringify({ slideId: currentSlideId, reaction }),
            });
            btn.style.transform = 'scale(1.25)';
            setTimeout(() => { btn.style.transform = 'scale(1)'; }, 150);
          } catch (err) {
            // drop if rate-limited
          }
        });
      });

      // Handle Questions
      qaInput.addEventListener('input', () => {
        qaCounter.textContent = qaInput.value.length + ' / 280';
      });

      document.getElementById('qa-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const content = qaInput.value.trim();
        if (!content || !currentSlideId) return;

        try {
          await api('/sessions/' + encodeURIComponent(sessionId) + '/questions', {
            method: 'POST',
            body: JSON.stringify({ slideId: currentSlideId, content }),
          });
          qaInput.value = '';
          qaCounter.textContent = '0 / 280';
          refreshState();
        } catch (err) {
          alert(err.message);
        }
      });

      // Restore & persist attendee display name in localStorage
      const attendeeNameInput = document.getElementById('attendee-name');
      try {
        const savedAttendeeName = localStorage.getItem('agora-attendee-name');
        if (savedAttendeeName && !attendeeNameInput.value) {
          attendeeNameInput.value = savedAttendeeName;
        }
      } catch {}
      attendeeNameInput.addEventListener('input', () => {
        try {
          const val = attendeeNameInput.value.trim();
          if (val) {
            localStorage.setItem('agora-attendee-name', val);
          } else {
            localStorage.removeItem('agora-attendee-name');
          }
        } catch {}
      });

      // Handle Join
      document.getElementById('attendee-join-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const displayName = attendeeNameInput.value.trim();
        try {
          if (displayName) {
            localStorage.setItem('agora-attendee-name', displayName);
          } else {
            localStorage.removeItem('agora-attendee-name');
          }
        } catch {}
        try {
          const participant = await api('/sessions/' + encodeURIComponent(sessionId) + '/join', {
            method: 'POST',
            body: JSON.stringify({ displayName: displayName || undefined }),
          });
          participantToken = participant.token;
          try {
            sessionStorage.setItem('agora-participant-token-' + sessionId, participantToken);
          } catch {}
          setupActiveView();
        } catch (err) {
          alert('Failed to join: ' + err.message);
        }
      });

      function setupActiveView() {
        joinCard.style.display = 'none';
        interactiveCard.style.display = 'block';
        connectWs();
        refreshState();
        if (pollTimer) clearInterval(pollTimer);
        pollTimer = setInterval(refreshState, 3500);
      }

      if (participantToken) {
        setupActiveView();
      }
    </script>
  </body>
</html>`;
}

/**
 * Serves the Agora RevealAudience browser runtime bundle and synchronization bridge.
 * Route: GET /assets/agora-reveal-plugin.js
 */
export function renderAgoraRevealPluginJs(): string {
  return `/**
 * Agora RevealAudience Plugin & Synchronization Bridge
 * Connects Reveal.js presentations to Agora live sessions.
 */
(function(global) {
  'use strict';

  function getQueryParam(name) {
    var match = RegExp('[?&]' + name + '=([^&]*)').exec(window.location.search);
    return match ? decodeURIComponent(match[1].replace(/\\+/g, ' ')) : null;
  }

  function getSlideId(slideEl, h, v) {
    if (!slideEl) return 'slide-' + (h + 1) + (v > 0 ? '-' + (v + 1) : '');
    var sid = slideEl.getAttribute('data-slide-id') || slideEl.getAttribute('id');
    return sid ? sid.trim() : ('slide-' + (h + 1) + (v > 0 ? '-' + (v + 1) : ''));
  }

  function escHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function injectAgoraSlideStylesOnce() {
    if (typeof document === 'undefined' || !document.head || document.getElementById('agora-slide-component-styles')) {
      return;
    }
    var style = document.createElement('style');
    style.id = 'agora-slide-component-styles';
    style.textContent =
      '.agora-slide-poll{background:#0f172a;color:#f8fafc;border:1px solid #334155;border-radius:14px;padding:1rem 1.25rem;text-align:left;font-size:0.56em;line-height:1.4;box-shadow:0 10px 28px rgba(2,6,23,0.22);}' +
      '.agora-poll-head{display:flex;justify-content:space-between;align-items:center;gap:0.75rem;flex-wrap:wrap;margin-bottom:0.65rem;}' +
      '.agora-poll-badge{background:#0b7c96;color:#fff;padding:0.2rem 0.6rem;border-radius:999px;font-size:0.8em;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;}' +
      '.agora-avg-pill{background:rgba(217,130,11,0.2);color:#fbbf24;border:1px solid rgba(251,191,36,0.4);padding:0.25rem 0.65rem;border-radius:999px;font-weight:700;margin-bottom:0.65rem;display:inline-block;}' +
      '.agora-poll-opts{display:grid;gap:0.45rem;}' +
      '.agora-poll-opts.compact{grid-template-columns:repeat(2,minmax(0,1fr));}' +
      '.agora-slide-poll{overflow-wrap:anywhere;}' +
      '.agora-slide-cloud{padding:.55em .75em;line-height:1.25;}' +
      '.agora-cloud-terms{display:flex;flex-wrap:wrap;align-items:baseline;gap:.22em .55em;margin-top:.35em;}' +
      '.agora-cloud-terms span{max-width:100%;}' +
      '.agora-poll-opt{background:#1e293b;border-radius:8px;padding:0.45rem 0.7rem;}' +
      '.agora-poll-opt-row{display:flex;justify-content:space-between;gap:0.5rem;font-weight:600;margin-bottom:0.25rem;}' +
      '.agora-reveal-results{background:#0b6580;color:#fff;border:1px solid #38bdf8;border-radius:6px;padding:0.35em 0.7em;margin:0.6em 0.5em 0 0;font:inherit;cursor:pointer;}' +
      '.agora-bar-track{height:8px;background:#334155;border-radius:999px;overflow:hidden;}' +
      '.agora-bar-fill{height:100%;background:linear-gradient(90deg,#38bdf8,#0b7c96);border-radius:999px;}' +
      '.agora-slide-qa{background:#0f172a;color:#f8fafc;border:1px solid #334155;border-radius:14px;padding:1rem 1.25rem;text-align:left;font-size:0.54em;max-height:62vh;overflow-y:auto;}' +
      '.agora-qa-list{display:grid;gap:0.55rem;margin-top:0.65rem;}' +
      '.agora-qa-card{background:#1e293b;border:1px solid #334155;border-radius:10px;padding:0.65rem 0.85rem;}' +
      '.agora-qa-meta{display:flex;gap:0.5rem;align-items:center;font-size:0.85em;color:#94a3b8;margin-bottom:0.3rem;flex-wrap:wrap;}' +
      '.agora-qa-votes{background:#0284c7;color:#fff;padding:0.12rem 0.5rem;border-radius:999px;font-weight:700;}' +
      '.agora-qa-status{padding:0.12rem 0.45rem;border-radius:4px;font-weight:700;text-transform:uppercase;font-size:0.85em;background:#eab308;color:#0f172a;}' +
      '.agora-qa-status.answered{background:#22c55e;}' +
      '.agora-qa-status.dismissed{background:#64748b;color:#f8fafc;}';
    document.head.appendChild(style);
  }

  var initialized = false;
  var AgoraRevealPlugin = {
    id: 'audience',
    init: function(deck) {
      var sessionId = getQueryParam('sessionId') || getQueryParam('session');
      var token = getQueryParam('token');
      var role = getQueryParam('role') || (token ? 'presenter' : 'projection');
      var stage = role === 'stage';
      var controlsNavigation = role === 'presenter' || stage;
      var stageReady = !stage;
      var stageMoved = false;
      var restoringStage = false;

      if (!sessionId || initialized) return;
      initialized = true;

      injectAgoraSlideStylesOnce();
      var sessionState = { activePolls: [], activeWordClouds: [], questions: [] };
      var refreshVersion = 0;
      var navigationVersion = 0;

      function renderPollInto(container, poll) {
        var typeLabels = {
          'single-choice': 'Single Choice',
          'single': 'Single Choice',
          'multiple-choice': 'Multiple Choice',
          'multiple': 'Multiple Choice',
          'binary': 'Yes / No',
          'rating': 'Rating Scale'
        };
        var typeLabel = typeLabels[poll.type] || 'Live Poll';
        var total = typeof poll.totalResponses === 'number' ? poll.totalResponses : 0;
        var counts = poll.countsByOptionId || {};
        var avgHtml = '';
        if (poll.resultsRevealed && poll.type === 'rating' && typeof poll.averageRating === 'number') {
          var maxScale = (poll.ratingScale && poll.ratingScale.max) || (poll.options && poll.options.length) || 5;
          avgHtml = '<div class="agora-avg-pill">Average Rating: &#9733; ' + escHtml(poll.averageRating) + ' / ' + escHtml(maxScale) + '</div>';
        }
        var opts = Array.isArray(poll.options) ? poll.options : [];
        var denom = Math.max(1, total);
        var optsHtml = opts.map(function(opt) {
          var label = escHtml(opt.label || opt.text || opt.id);
          if (!poll.resultsRevealed) {
            return '<div class="agora-poll-opt"><div class="agora-poll-opt-row"><span>' + label + '</span></div></div>';
          }
          var count = counts[opt.id] || 0;
          var pct = total > 0 ? Math.round((count / denom) * 100) : 0;
          return '<div class="agora-poll-opt">' +
            '<div class="agora-poll-opt-row"><span>' + label + '</span><span>' + count + ' (' + pct + '%)</span></div>' +
            '<div class="agora-bar-track"><div class="agora-bar-fill" style="width:' + pct + '%;"></div></div>' +
          '</div>';
        }).join('');
        var footerNote = poll.resultsRevealed
          ? ('Total votes: ' + total)
          : ('Voting ' + escHtml(poll.status || 'open') + ' on your phone &middot; results hidden until revealed');
        container.innerHTML = '<div class="agora-slide-poll">' +
          '<div class="agora-poll-head"><strong>' + escHtml(poll.question) + '</strong><span class="agora-poll-badge">' + escHtml(typeLabel) + '</span></div>' +
          avgHtml +
          '<div class="agora-poll-opts' + (opts.length > 5 ? ' compact' : '') + '">' + optsHtml + '</div>' +
          '<div style="margin-top:0.55rem;color:#94a3b8;font-size:0.85em;">' + footerNote + '</div>' +
        '</div>';
        if (role === 'presenter' && token && poll.status === 'open' && !poll.resultsRevealed &&
            poll.pollId.indexOf('deck-poll-') === 0) {
          var reveal = document.createElement('button');
          reveal.type = 'button';
          reveal.className = 'agora-reveal-results';
          reveal.textContent = 'Show poll results';
          var feedback = document.createElement('span');
          feedback.setAttribute('role', 'status');
          reveal.addEventListener('click', function() {
            reveal.disabled = true;
            fetch('/api/v1/sessions/' + encodeURIComponent(sessionId) + '/polls/' +
              encodeURIComponent(poll.pollId) + '/reveal', {
                method: 'POST', headers: { Authorization: 'Bearer ' + token }
              }).then(function(response) {
                if (!response.ok) throw new Error('Poll results could not be shown.');
                refreshSessionState(false);
              }).catch(function() {
                feedback.textContent = 'Could not show results. Try again.';
                reveal.disabled = false;
              });
          });
          container.firstElementChild.append(reveal, feedback);
        }
      }

      function renderQaInto(container, questions) {
        var visible = (questions || []).filter(function(q) { return q.status !== 'dismissed'; });
        visible.sort(function(a, b) { return (b.upvotes || 0) - (a.upvotes || 0); });
        var cards = visible.length === 0
          ? '<p style="color:#94a3b8;margin:0.5rem 0 0 0;">No audience questions submitted yet.</p>'
          : visible.slice(0, 8).map(function(q) {
              return '<div class="agora-qa-card">' +
                '<div class="agora-qa-meta">' +
                  '<span class="agora-qa-votes">&#9650; ' + (q.upvotes || 0) + '</span>' +
                  '<span class="agora-qa-status ' + escHtml(q.status) + '">' + escHtml(q.status) + '</span>' +
                  '<span>' + escHtml(q.participantName || 'Anonymous') + '</span>' +
                  '<span>&bull; ' + escHtml(q.slideId) + '</span>' +
                '</div>' +
                '<div style="font-weight:600;color:#f8fafc;">' + escHtml(q.content) + '</div>' +
              '</div>';
            }).join('');
        container.innerHTML = '<div class="agora-slide-qa">' +
          '<div class="agora-poll-head"><strong>Live Audience Q&amp;A</strong><span class="agora-poll-badge">' + visible.length + ' questions</span></div>' +
          '<div class="agora-qa-list">' + cards + '</div>' +
        '</div>';
      }

      function slideMount(slide, type, prepared) {
        if (!prepared && slide.getAttribute('data-component') !== type) {
          return slide.querySelector('[data-component="' + type + '"]');
        }
        var mount = slide.querySelector('[data-agora-mount="' + type + '"]');
        if (!mount) {
          mount = document.createElement('div');
          mount.setAttribute('data-agora-mount', type);
          slide.appendChild(mount);
        }
        return mount;
      }

      function renderCurrentSlideComponents() {
        var currentSlide = deck.getCurrentSlide ? deck.getCurrentSlide() : null;
        if (!currentSlide) return;
        var indices = deck.getIndices ? deck.getIndices(currentSlide) : { h: 0, v: 0 };
        var slideId = getSlideId(currentSlide, indices.h || 0, indices.v || 0);
        var slidePolls = sessionState.activePolls.filter(function(p) {
          return p.slideId === slideId && p.status !== 'draft';
        });
        var authoredPoll = slidePolls.find(function(p) { return p.pollId.indexOf('deck-poll-') === 0; });
        var pollHost = authoredPoll || currentSlide.getAttribute('data-component') === 'audience-poll'
          ? currentSlide : currentSlide.querySelector('[data-component="audience-poll"]');
        var poll = authoredPoll || (pollHost && slidePolls[0]);
        var pollEl = currentSlide.querySelector('[data-agora-mount="audience-poll"]');
        if (poll) {
          pollEl = slideMount(currentSlide, 'audience-poll', true);
          if (pollEl.parentElement !== pollHost) pollHost.appendChild(pollEl);
          renderPollInto(pollEl, poll);
        } else if (pollEl) {
          pollEl.remove();
        }

        var slideClouds = sessionState.activeWordClouds.filter(function(wc) {
          return wc.slideId === slideId && wc.status !== 'draft';
        });
        var cloud = slideClouds.find(function(wc) { return wc.promptId.indexOf('deck-wc-') === 0; }) ||
          slideClouds.find(function(wc) { return wc.status === 'open'; }) || slideClouds[0];
        if (cloud) {
          var cloudEl = slideMount(currentSlide, 'audience-word-cloud', true);
          var terms = cloud.terms || [];
          var displayedTerms = terms.slice(0, 40);
          var density = terms.length > 12 ? 0.8 : 1;
          var words = displayedTerms.map(function(term) {
            var size = density * (0.85 + 0.35 * term.count / Math.max(1, terms[0].count));
            return '<span style="font-size:' + size.toFixed(2) + 'em">' + escHtml(term.term) + '</span>';
          }).join('');
          if (terms.length > displayedTerms.length) {
            words += '<span>+' + (terms.length - displayedTerms.length) + ' more</span>';
          }
          cloudEl.innerHTML = '<div class="agora-slide-poll agora-slide-cloud"><strong>' + escHtml(cloud.prompt) +
            '</strong><div class="agora-cloud-terms">' + (words || 'Send a word from your phone.') + '</div></div>';
        }

        var qaEl = slideMount(currentSlide, 'audience-qa', false);
        if (qaEl) {
          if (stage) qaEl.innerHTML = '<div class="agora-slide-qa"><strong>Audience Q&amp;A</strong></div>';
          else renderQaInto(qaEl, sessionState.questions);
        }
        if ((pollEl || cloud || qaEl) && typeof deck.layout === 'function') deck.layout();
      }

      function refreshSessionState(follow) {
        var version = ++refreshVersion;
        var navigation = navigationVersion;
        var fetchOpts = token ? { headers: { Authorization: 'Bearer ' + token } } : undefined;
        fetch('/api/v1/sessions/' + encodeURIComponent(sessionId), fetchOpts)
          .then(function(r) { return r.ok ? r.json() : null; })
          .then(function(data) {
            if (!data || version !== refreshVersion) return;
            sessionState.activePolls = data.activePolls || [];
            sessionState.activeWordClouds = data.activeWordClouds || [];
            sessionState.questions = data.questions || [];
            if (stage && !stageReady && data.session) {
              if (!stageMoved) {
                var stageSlide = (data.slides || []).find(function(s) { return s.id === data.session.currentSlideId; });
                restoringStage = true;
                try {
                  if (stageSlide) deck.slide(stageSlide.horizontalIndex, stageSlide.verticalIndex);
                } finally {
                  restoringStage = false;
                }
              }
              stageReady = true;
              if (stageMoved) publishCurrentSlide();
            } else if (follow && navigation === navigationVersion && !controlsNavigation && data.session) {
              var active = (data.slides || []).find(function(s) { return s.id === data.session.currentSlideId; });
              if (active) deck.slide(active.horizontalIndex, active.verticalIndex);
            }
            renderCurrentSlideComponents();
          })
          .catch(function() {});
      }

      var protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      var wsUrl = protocol + '//' + window.location.host + '/api/v1/sessions/' + encodeURIComponent(sessionId) + '/ws';
      if (token) wsUrl += '?token=' + encodeURIComponent(token);

      var ws = null;

      function publishCurrentSlide() {
        if (!controlsNavigation || !stageReady || !token || !ws || ws.readyState !== WebSocket.OPEN) return;
        var slide = deck.getCurrentSlide();
        if (!slide) return;
        var indices = deck.getIndices(slide);
        var h = indices.h || 0;
        var v = indices.v || 0;
        ws.send(JSON.stringify({
          type: 'slide.changed',
          sessionId: sessionId,
          payload: { slideId: getSlideId(slide, h, v), horizontalIndex: h, verticalIndex: v }
        }));
      }

      function connect() {
        try {
          ws = new WebSocket(wsUrl);
          ws.onopen = function() {
            if (controlsNavigation && stageReady) publishCurrentSlide();
            refreshSessionState(true);
          };
          ws.onmessage = function(ev) {
            try {
              var event = JSON.parse(ev.data);
              if (event.type === 'slide.changed' && event.payload) {
                navigationVersion += 1;
                if (!controlsNavigation) {
                  var p = event.payload;
                  if (typeof p.horizontalIndex === 'number') deck.slide(p.horizontalIndex, p.verticalIndex || 0);
                }
                refreshSessionState(false);
              } else if (event.type && event.type !== 'poll.voted' && /^(poll|question|wordcloud)\\./.test(event.type)) {
                refreshSessionState(!navigationVersion);
              } else if (event.type === 'session.state') {
                refreshSessionState(true);
              }
            } catch (_) {}
          };
          ws.onclose = function() { setTimeout(connect, 3000); };
        } catch (_) {}
      }

      deck.on('slidechanged', function() {
        if (stage && !restoringStage) stageMoved = true;
        if (!restoringStage) publishCurrentSlide();
        renderCurrentSlideComponents();
      });
      connect();
      refreshSessionState(true);
    }
  };

  global.RevealAudience = AgoraRevealPlugin;
  global.AgoraRevealSync = {
    init: function() {
      var deck = global.Reveal;
      if (!deck || typeof deck.on !== 'function' || initialized) return;
      if (deck.isReady && deck.isReady()) AgoraRevealPlugin.init(deck);
      else deck.on('ready', function() { AgoraRevealPlugin.init(deck); });
    }
  };

  if (typeof document !== 'undefined') {
    if (document.readyState === 'complete' || document.readyState === 'interactive') {
      setTimeout(function() { global.AgoraRevealSync.init(); }, 100);
    } else {
      document.addEventListener('DOMContentLoaded', function() {
        global.AgoraRevealSync.init();
      });
    }
  }
})(typeof window !== 'undefined' ? window : this);
`;
}

/**
 * Dynamically injects the Agora synchronization script and RevealAudience plugin
 * before </body> in the presentation index.html.
 */
export function injectAgoraRevealPlugin(html: string): string {
  const injection = `<!-- Agora Reveal.js Audience Synchronization Plugin -->
<script src="/assets/agora-reveal-plugin.js?v=5"></script>
<script>
  if (typeof window !== 'undefined' && window.AgoraRevealSync) {
    window.AgoraRevealSync.init();
  }
</script>`;

  if (/<\/body>/i.test(html)) {
    return html.replace(/<\/body>/i, `${injection}\n</body>`);
  }
  return `${html}\n${injection}`;
}

/**
 * Route: GET /projector/:sessionId (when deck assets are present)
 * Full-screen interactive Reveal.js projector view with real-time slide synchronization,
 * floating non-intrusive HUD (QR code, join URL, active attendee count),
 * animated emoji reaction stream (👍, 🤔, ❤️, 😴), and real-time poll overlay modal.
 * Includes offline keyboard fallback.
 */
export function renderProjectorDeckPageShell(
  session: PresentationSession,
  presentation: Presentation,
): string {
  const safeSessionId = serializeInlineJson(session.id);
  const safePresId = serializeInlineJson(presentation.id);
  const qrSrc =
    session.qrCodeDataUrl ||
    `data:image/svg+xml;utf8,${encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#fff"/><text y="50" font-size="8" fill="#000">Agora QR</text></svg>`,
    )}`;

  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${escapeHtml(presentation.title)} — Agora Projector View</title>
    <style>
      :root {
        color-scheme: dark;
        --color-bg: #000000;
        --color-surface: rgba(15, 23, 42, 0.9);
        --color-border: rgba(255, 255, 255, 0.12);
        --color-text: #f8fafc;
        --color-muted: #94a3b8;
        font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      }
      * { box-sizing: border-box; }
      html, body {
        margin: 0;
        padding: 0;
        width: 100%;
        height: 100%;
        overflow: hidden;
        background: var(--color-bg);
        color: var(--color-text);
      }
      #projector-deck-frame {
        position: fixed;
        inset: 0;
        width: 100vw;
        height: 100vh;
        border: none;
        z-index: 1;
        background: #000000;
      }
      #projector-hud {
        position: fixed;
        bottom: 24px;
        right: 24px;
        z-index: 50;
        display: flex;
        align-items: center;
        gap: 12px;
        padding: 10px 14px;
        background: var(--color-surface);
        backdrop-filter: blur(10px);
        border: 1px solid var(--color-border);
        border-radius: 14px;
        box-shadow: 0 10px 30px rgba(0, 0, 0, 0.5);
        pointer-events: auto;
        user-select: none;
      }
      .hud-qr {
        width: 44px;
        height: 44px;
        border-radius: 6px;
        background: #ffffff;
        padding: 2px;
        object-fit: contain;
      }
      .hud-info {
        display: flex;
        flex-direction: column;
        gap: 2px;
      }
      .hud-label {
        font-size: 0.75rem;
        color: var(--color-muted);
        text-transform: uppercase;
        letter-spacing: 0.05em;
        font-weight: 600;
      }
      .hud-url {
        font-size: 0.95rem;
        font-weight: 700;
        color: #93c5fd;
        text-decoration: none;
      }
      .hud-url:hover {
        text-decoration: underline;
      }
      .hud-counter {
        display: flex;
        align-items: center;
        gap: 5px;
        font-size: 0.9rem;
        font-weight: 600;
        color: #f8fafc;
        border-left: 1px solid rgba(255, 255, 255, 0.15);
        padding-left: 12px;
      }
      #reaction-stream {
        position: fixed;
        inset: 0;
        pointer-events: none;
        overflow: hidden;
        z-index: 60;
      }
      @keyframes floatUpAndFade {
        0% {
          opacity: 0;
          transform: translateY(0) scale(0.6);
        }
        15% {
          opacity: 1;
          transform: translateY(-30px) scale(1.2);
        }
        75% {
          opacity: 0.95;
          transform: translateY(-200px) scale(1.0);
        }
        100% {
          opacity: 0;
          transform: translateY(-300px) scale(0.8);
        }
      }
      .floating-reaction {
        position: absolute;
        bottom: 30px;
        font-size: 2.75rem;
        user-select: none;
        animation: floatUpAndFade 3s cubic-bezier(0.2, 0.8, 0.2, 1) forwards;
      }
      #poll-overlay,
      #qa-overlay {
        position: fixed;
        inset: 0;
        background: rgba(5, 7, 13, 0.85);
        backdrop-filter: blur(8px);
        display: none;
        place-items: center;
        z-index: 70;
        padding: 1.5rem;
      }
      .hud-qa-btn {
        background: rgba(59, 130, 246, 0.2);
        border: 1px solid rgba(59, 130, 246, 0.45);
        color: #f8fafc;
        border-radius: 10px;
        padding: 0.35rem 0.65rem;
        font-size: 0.9rem;
        font-weight: 600;
        cursor: pointer;
      }
      .poll-avg-callout {
        margin-bottom: 1rem;
        padding: 0.65rem 1rem;
        border-radius: 12px;
        background: rgba(59, 130, 246, 0.16);
        border: 1px solid rgba(59, 130, 246, 0.4);
        color: #93c5fd;
        font-size: 1.15rem;
        font-weight: 700;
      }
      .qa-proj-item {
        background: rgba(30, 41, 59, 0.85);
        border: 1px solid var(--color-border);
        border-radius: 12px;
        padding: 0.85rem 1rem;
        display: flex;
        justify-content: space-between;
        gap: 1rem;
        align-items: center;
      }
      .poll-modal-card {
        background: #0f172a;
        border: 1px solid var(--color-border);
        border-radius: 20px;
        padding: 2rem;
        max-width: 650px;
        width: 100%;
        box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.7);
        color: #f8fafc;
      }
      .poll-modal-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        margin-bottom: 1.5rem;
      }
      .poll-modal-title {
        margin: 0;
        font-size: 1.5rem;
        font-weight: 700;
      }
      .poll-close-btn {
        background: transparent;
        border: none;
        color: var(--color-muted);
        font-size: 1.75rem;
        cursor: pointer;
        line-height: 1;
        padding: 0.25rem;
      }
      .poll-close-btn:hover {
        color: #ffffff;
      }
      .poll-options-list {
        list-style: none;
        margin: 0;
        padding: 0;
        display: grid;
        gap: 1rem;
      }
      .poll-option-row {
        display: grid;
        gap: 0.35rem;
      }
      .poll-option-meta {
        display: flex;
        justify-content: space-between;
        font-weight: 600;
        font-size: 0.95rem;
      }
      .poll-bar-track {
        height: 14px;
        background: rgba(255, 255, 255, 0.1);
        border-radius: 999px;
        overflow: hidden;
      }
      .poll-bar-fill {
        height: 100%;
        background: linear-gradient(90deg, #3b82f6 0%, #8b5cf6 100%);
        border-radius: 999px;
        transition: width 0.4s ease-out;
      }
      .poll-modal-footer {
        margin-top: 1.25rem;
        text-align: right;
        color: var(--color-muted);
        font-size: 0.9rem;
      }
    </style>
  </head>
  <body>
    <iframe
      id="projector-deck-frame"
      src="/deck/${encodeURIComponent(presentation.id)}/index.html?sessionId=${encodeURIComponent(session.id)}&role=projection"
      title="${escapeHtml(presentation.title)} slide deck"
      allow="autoplay; fullscreen"
      tabindex="0"
    ></iframe>

    <div id="reaction-stream" aria-hidden="true"></div>

    <aside id="projector-hud" aria-label="Session connection and attendee metrics">
      <img src="${qrSrc}" alt="Audience Join QR code" class="hud-qr" />
      <div class="hud-info">
        <span class="hud-label">Join live at</span>
        <a href="/audience/${encodeURIComponent(session.id)}" class="hud-url" target="_blank" rel="noopener">/audience/${escapeHtml(session.id)}</a>
      </div>
      <div class="hud-counter" aria-live="polite" title="Active attendees">
        <span>👥</span>
        <span id="attendee-count">${session.connectedParticipants || 0}</span>
      </div>
      <button type="button" id="btn-toggle-qa" class="hud-qa-btn" aria-label="Toggle audience Q&amp;A">
        💬 <span id="qa-count">0</span>
      </button>
    </aside>

    <div id="poll-overlay" role="dialog" aria-modal="true" aria-labelledby="poll-modal-title">
      <div class="poll-modal-card">
        <div class="poll-modal-header">
          <h2 id="poll-modal-title" class="poll-modal-title">Live Poll Results</h2>
          <button id="btn-close-poll" class="poll-close-btn" aria-label="Close poll results">&times;</button>
        </div>
        <div id="poll-avg-callout" class="poll-avg-callout" hidden></div>
        <ul id="poll-modal-options" class="poll-options-list"></ul>
        <footer id="poll-modal-footer" class="poll-modal-footer">Total Votes: 0</footer>
      </div>
    </div>

    <div id="qa-overlay" role="dialog" aria-modal="true" aria-labelledby="qa-modal-title">
      <div class="poll-modal-card">
        <div class="poll-modal-header">
          <h2 id="qa-modal-title" class="poll-modal-title">Audience Q&amp;A</h2>
          <button id="btn-close-qa" class="poll-close-btn" aria-label="Close Q&amp;A">&times;</button>
        </div>
        <ul id="qa-modal-list" class="poll-options-list"></ul>
      </div>
    </div>

    <script>
      const sessionId = ${safeSessionId};
      const presentationId = ${safePresId};
      const frame = document.getElementById('projector-deck-frame');
      const attendeeCountEl = document.getElementById('attendee-count');
      const qaCountEl = document.getElementById('qa-count');
      const reactionStream = document.getElementById('reaction-stream');
      const pollOverlay = document.getElementById('poll-overlay');
      const pollTitleEl = document.getElementById('poll-modal-title');
      const pollAvgEl = document.getElementById('poll-avg-callout');
      const pollOptionsEl = document.getElementById('poll-modal-options');
      const pollFooterEl = document.getElementById('poll-modal-footer');
      const closePollBtn = document.getElementById('btn-close-poll');
      const qaOverlay = document.getElementById('qa-overlay');
      const qaListEl = document.getElementById('qa-modal-list');
      let liveQuestions = [];

      function esc(str) {
        return String(str ?? '')
          .replaceAll('&', '&amp;')
          .replaceAll('<', '&lt;')
          .replaceAll('>', '&gt;')
          .replaceAll('"', '&quot;')
          .replaceAll("'", '&#39;');
      }

      closePollBtn.addEventListener('click', () => { pollOverlay.style.display = 'none'; });
      document.getElementById('btn-close-qa').addEventListener('click', () => { qaOverlay.style.display = 'none'; });
      document.getElementById('btn-toggle-qa').addEventListener('click', () => {
        qaOverlay.style.display = qaOverlay.style.display === 'grid' ? 'none' : 'grid';
      });

      function renderPollResults(data) {
        if (!data) return;
        const summary = data.summary || data;
        const totalVotes = typeof summary.totalResponses === 'number' ? summary.totalResponses : (data.totalVotes || 0);
        const counts = summary.countsByOptionId || data.results || {};
        const options = summary.options || [];

        pollTitleEl.textContent = summary.question || 'Live Poll Results';
        pollFooterEl.textContent = 'Total Responses: ' + totalVotes;
        if (summary.type === 'rating' && typeof summary.averageRating === 'number') {
          const maxScale = (summary.ratingScale && summary.ratingScale.max) || options.length || 5;
          pollAvgEl.hidden = false;
          pollAvgEl.textContent = 'Average Rating: ★ ' + summary.averageRating + ' / ' + maxScale;
        } else {
          pollAvgEl.hidden = true;
        }

        const optionEntries = options.length > 0
          ? options.map(opt => ({ id: opt.id, label: opt.label || opt.text || opt.id, count: counts[opt.id] || 0 }))
          : Object.entries(counts).map(([id, count]) => ({ id, label: id, count }));

        const total = Math.max(1, totalVotes);
        pollOptionsEl.innerHTML = optionEntries.map(item => {
          const pct = totalVotes > 0 ? Math.round((item.count / total) * 100) : 0;
          return '<li class="poll-option-row">' +
            '<div class="poll-option-meta">' +
              '<span>' + esc(item.label) + '</span>' +
              '<span>' + item.count + ' (' + pct + '%)</span>' +
            '</div>' +
            '<div class="poll-bar-track">' +
              '<div class="poll-bar-fill" style="width: ' + pct + '%"></div>' +
            '</div>' +
          '</li>';
        }).join('');

        pollOverlay.style.display = 'grid';
      }

      function renderQaOverlay() {
        const pending = liveQuestions.filter((q) => q.status !== 'dismissed');
        qaCountEl.textContent = String(pending.length);
        if (pending.length === 0) {
          qaListEl.innerHTML = '<li style="color: var(--color-muted);">No audience questions yet.</li>';
          return;
        }
        const sorted = [...pending].sort((a, b) => (b.upvotes || 0) - (a.upvotes || 0));
        qaListEl.innerHTML = sorted.slice(0, 8).map((q) =>
          '<li class="qa-proj-item">' +
            '<div><div style="font-weight: 600;">' + esc(q.content) + '</div>' +
            '<div style="font-size: 0.8rem; color: var(--color-muted);">' + esc(q.participantName || 'Anonymous') + ' · ' + esc(q.status) + '</div></div>' +
            '<span style="font-weight: 700; color: #93c5fd;">▲ ' + (q.upvotes || 0) + '</span>' +
          '</li>'
        ).join('');
      }

      fetch('/api/v1/sessions/' + encodeURIComponent(sessionId))
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (!data) return;
          if (Array.isArray(data.questions)) {
            liveQuestions = data.questions;
            renderQaOverlay();
          }
        })
        .catch(() => {});

      function spawnReaction(emoji) {
        if (!emoji) return;
        const el = document.createElement('div');
        el.className = 'floating-reaction';
        el.textContent = emoji;
        el.style.left = (70 + Math.random() * 25) + '%';
        reactionStream.appendChild(el);
        setTimeout(() => el.remove(), 3000);
      }

      // Offline fallback & Keyboard Navigation forwarding
      window.addEventListener('keydown', (e) => {
        const navKeys = ['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown', ' ', 'PageDown', 'PageUp'];
        if (navKeys.includes(e.key)) {
          if (frame && frame.contentWindow) {
            try {
              const reveal = frame.contentWindow.Reveal;
              if (reveal) {
                if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'PageDown') {
                  reveal.next();
                } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
                  reveal.prev();
                } else if (e.key === 'ArrowDown') {
                  reveal.down();
                } else if (e.key === 'ArrowUp') {
                  reveal.up();
                }
              }
              frame.contentWindow.dispatchEvent(
                new KeyboardEvent('keydown', { key: e.key, code: e.code, bubbles: true })
              );
            } catch (_) {}
          }
        }
      });

      // WebSocket synchronization
      let ws = null;
      let retryDelay = 1000;

      function connectWS() {
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const wsUrl = protocol + '//' + window.location.host + '/api/v1/sessions/' + encodeURIComponent(sessionId) + '/ws?role=projection';
        ws = new WebSocket(wsUrl);

        ws.addEventListener('open', () => {
          retryDelay = 1000;
        });

        ws.addEventListener('message', (ev) => {
          try {
            const event = JSON.parse(ev.data);
            if (!event || !event.type) return;

            if (event.type === 'slide.changed' && event.payload) {
              const p = event.payload;
              if (frame && frame.contentWindow && frame.contentWindow.Reveal) {
                try {
                  frame.contentWindow.Reveal.slide(p.horizontalIndex, p.verticalIndex || 0);
                } catch (_) {}
              }
            } else if (event.type === 'reaction.added' && event.payload) {
              spawnReaction(event.payload.reaction);
            } else if (event.type === 'poll.results') {
              if (event.payload && event.payload.resultsRevealed && !String(event.payload.pollId).startsWith('deck-poll-')) {
                renderPollResults(event.payload);
              }
            } else if (event.type === 'question.submitted' && event.payload) {
              liveQuestions = liveQuestions.filter((q) => q.id !== event.payload.id).concat(event.payload);
              renderQaOverlay();
            } else if (event.type === 'question.updated' && event.payload) {
              liveQuestions = liveQuestions.map((q) => (q.id === event.payload.id ? { ...q, ...event.payload } : q));
              renderQaOverlay();
            } else if (event.type === 'question.upvoted' && event.payload) {
              liveQuestions = liveQuestions.map((q) => (q.id === event.payload.questionId ? { ...q, upvotes: event.payload.voteCount ?? event.payload.upvotes ?? q.upvotes } : q));
              renderQaOverlay();
            } else if (event.type === 'session.joined' && event.payload) {
              if (typeof event.payload.connectedParticipants === 'number') {
                attendeeCountEl.textContent = String(event.payload.connectedParticipants);
              }
            } else if (event.type === 'session.state' && event.payload) {
              if (typeof event.payload.connectedParticipants === 'number') {
                attendeeCountEl.textContent = String(event.payload.connectedParticipants);
              }
            }
          } catch (_) {}
        });

        ws.addEventListener('close', () => {
          setTimeout(connectWS, retryDelay);
          retryDelay = Math.min(retryDelay * 2, 10000);
        });
      }

      connectWS();
      window.addEventListener('beforeunload', () => ws?.close());
    </script>
  </body>
</html>`;
}
