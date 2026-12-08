import {
  type DeckDocument,
  type EditorSlide,
  REVEAL_THEMES,
  REVEAL_TRANSITIONS,
  type RevealTheme,
  type RevealTransition,
  type SlideMetadata,
  escapeHtml,
  safeUrlAttribute,
  stripHtmlFromText,
} from '@agora/contracts';
import {
  normalizeSlideInteraction,
  parseRevealDeckHtml,
  stripHtmlComments,
} from './slide-parser.js';

const REVEAL_CDN_BASE = 'https://cdn.jsdelivr.net/npm/reveal.js@5.1.0';
const REVEAL_MERMAID_CDN =
  'https://cdn.jsdelivr.net/npm/reveal.js-mermaid-plugin@11.15.0/plugin/mermaid/mermaid.js';

export function isValidRevealTheme(value: unknown): value is RevealTheme {
  return typeof value === 'string' && (REVEAL_THEMES as readonly string[]).includes(value);
}

export function isValidRevealTransition(value: unknown): value is RevealTransition {
  return typeof value === 'string' && (REVEAL_TRANSITIONS as readonly string[]).includes(value);
}

function trimChar(input: string, ch: string): string {
  let start = 0;
  while (start < input.length && input[start] === ch) {
    start++;
  }
  let end = input.length;
  while (end > start && input[end - 1] === ch) {
    end--;
  }
  return input.slice(start, end);
}

function sanitizeSlideId(raw: string | undefined, fallback: string): string {
  const cleaned = trimChar(
    (raw ?? '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-'),
    '-',
  );
  return cleaned || fallback;
}

function extractFirstMarkdownHeading(content: string): string | undefined {
  for (const rawLine of content.split('\n')) {
    const line = rawLine.trimStart();
    let hashes = 0;
    while (hashes < 6 && line[hashes] === '#') {
      hashes++;
    }
    if (hashes >= 1 && (line[hashes] === ' ' || line[hashes] === '\t')) {
      const cleaned = line
        .slice(hashes + 1)
        .replace(/[#*_`~]+/g, '')
        .trim();
      if (cleaned) return cleaned;
    }
  }
  return undefined;
}

function deriveSlideTitle(slide: Partial<EditorSlide>, fallback: string): string {
  const explicit = slide.title ? stripHtmlFromText(slide.title).trim() : '';
  if (explicit) return explicit;

  const content = slide.content ?? '';
  if (slide.format === 'markdown') {
    const mdTitle = extractFirstMarkdownHeading(content);
    if (mdTitle) return mdTitle;
  } else {
    const htmlHeading = content.match(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/i);
    if (htmlHeading?.[1]) {
      const cleaned = stripHtmlFromText(htmlHeading[1]).trim();
      if (cleaned) return cleaned;
    }
  }

  return fallback;
}

function sanitizeBackgroundImage(raw: string | undefined): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^images\/[a-zA-Z0-9._-]+$/.test(trimmed)) {
    return escapeHtml(trimmed);
  }
  const safe = safeUrlAttribute(trimmed, true);
  return safe === '#' ? '' : safe;
}

function sanitizeBackgroundColor(raw: string | undefined): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (/^#[0-9a-fA-F]{3,8}$/.test(trimmed) || /^rgba?\(\s*\d+\s*,\s*\d+\s*,\s*\d+/.test(trimmed)) {
    return escapeHtml(trimmed);
  }
  return '';
}

/**
 * Normalizes a 2D list of editor slides into compact (h, v) coordinates,
 * unique IDs, derived titles, and matching SlideMetadata records.
 */
export function normalizeDeckSlides(
  rawSlides: EditorSlide[],
  presentationId = '',
): { slides: EditorSlide[]; metadata: SlideMetadata[] } {
  const source =
    rawSlides.length > 0
      ? rawSlides
      : [
          {
            id: 'slide-1',
            title: 'Title Slide',
            horizontalIndex: 0,
            verticalIndex: 0,
            format: 'markdown' as const,
            content: '# Title Slide\n\nWelcome to Agora',
          },
        ];

  // Group into columns by raw horizontalIndex ascending
  const columnsMap = new Map<number, EditorSlide[]>();
  for (const slide of source) {
    const h = Number.isFinite(slide.horizontalIndex)
      ? Math.max(0, Math.floor(slide.horizontalIndex))
      : 0;
    const col = columnsMap.get(h) ?? [];
    col.push(slide);
    columnsMap.set(h, col);
  }

  const sortedColKeys = Array.from(columnsMap.keys()).sort((a, b) => a - b);
  const usedIds = new Set<string>();
  const normalizedSlides: EditorSlide[] = [];
  const metadata: SlideMetadata[] = [];
  let order = 0;

  sortedColKeys.forEach((colKey, compactH) => {
    const colSlides = (columnsMap.get(colKey) ?? []).slice().sort((a, b) => {
      const av = Number.isFinite(a.verticalIndex) ? a.verticalIndex : 0;
      const bv = Number.isFinite(b.verticalIndex) ? b.verticalIndex : 0;
      return av - bv;
    });

    colSlides.forEach((raw, compactV) => {
      const currentOrder = order++;
      const fallbackId =
        compactV > 0 ? `slide-${compactH + 1}-${compactV + 1}` : `slide-${compactH + 1}`;
      let id = sanitizeSlideId(raw.id, fallbackId);
      let suffix = 2;
      while (usedIds.has(id)) {
        id = `${sanitizeSlideId(raw.id, fallbackId)}-${suffix++}`;
      }
      usedIds.add(id);

      const title = deriveSlideTitle(raw, `Slide ${currentOrder + 1}`);
      const format = raw.format === 'html' ? 'html' : 'markdown';
      const interaction = normalizeSlideInteraction(raw.interaction);
      const normalized: EditorSlide = {
        id,
        title,
        horizontalIndex: compactH,
        verticalIndex: compactV,
        format,
        content: typeof raw.content === 'string' ? raw.content : '',
        notes: typeof raw.notes === 'string' && raw.notes.trim() ? raw.notes : undefined,
        backgroundColor: sanitizeBackgroundColor(raw.backgroundColor) || undefined,
        backgroundImage: sanitizeBackgroundImage(raw.backgroundImage) || undefined,
        transition: isValidRevealTransition(raw.transition) ? raw.transition : undefined,
        isQaSlide: Boolean(raw.isQaSlide),
        ...(interaction && { interaction }),
      };

      normalizedSlides.push(normalized);
      metadata.push({
        id,
        presentationId,
        title,
        horizontalIndex: compactH,
        verticalIndex: compactV,
        order: currentOrder,
        isQaSlide: normalized.isQaSlide || undefined,
        ...(interaction && { interaction }),
      });
    });
  });

  return { slides: normalizedSlides, metadata };
}

function renderSlideSection(slide: EditorSlide): string {
  const attrs: string[] = [
    `data-slide-id="${escapeHtml(slide.id)}"`,
    `data-title="${escapeHtml(slide.title)}"`,
  ];
  if (slide.backgroundColor) {
    attrs.push(`data-background-color="${slide.backgroundColor}"`);
  }
  if (slide.backgroundImage) {
    attrs.push(`data-background-image="${slide.backgroundImage}"`);
  }
  if (slide.transition) {
    attrs.push(`data-transition="${escapeHtml(slide.transition)}"`);
  }
  if (slide.interaction) {
    attrs.push(`data-agora-interaction="${escapeHtml(JSON.stringify(slide.interaction))}"`);
  }
  if (slide.isQaSlide) {
    attrs.push('data-component="audience-qa"');
  }

  if (slide.format === 'markdown') {
    const safeBody = slide.content.replace(/<\/textarea/gi, '&lt;/textarea');
    const safeNotes = slide.notes
      ? `\n\nNote:\n${slide.notes.replace(/<\/textarea/gi, '&lt;/textarea')}`
      : '';
    return `          <section ${attrs.join(' ')} data-markdown data-separator-notes="^Note:">\n            <textarea data-template>\n${safeBody}${safeNotes}\n            </textarea>\n          </section>`;
  }

  const notesHtml = slide.notes
    ? `\n            <aside class="notes">${escapeHtml(slide.notes)}</aside>`
    : '';
  return `          <section ${attrs.join(' ')}>\n            ${slide.content}${notesHtml}\n          </section>`;
}

/**
 * Compiles a DeckDocument into a complete Reveal.js 5.x HTML presentation
 * with true 2D horizontal/vertical nested <section> stacks.
 */
export function compileDeckToRevealHtml(
  doc: DeckDocument,
  options?: { previewMode?: boolean; baseHref?: string },
): string {
  const theme: RevealTheme = isValidRevealTheme(doc.theme) ? doc.theme : 'black';
  const transition: RevealTransition = isValidRevealTransition(doc.transition)
    ? doc.transition
    : 'slide';
  const { slides } = normalizeDeckSlides(doc.slides);

  const columns = new Map<number, EditorSlide[]>();
  for (const slide of slides) {
    const list = columns.get(slide.horizontalIndex) ?? [];
    list.push(slide);
    columns.set(slide.horizontalIndex, list);
  }

  const sectionBlocks: string[] = [];
  for (const colIdx of Array.from(columns.keys()).sort((a, b) => a - b)) {
    const colSlides = columns.get(colIdx) ?? [];
    if (colSlides.length === 1) {
      sectionBlocks.push(renderSlideSection(colSlides[0]!));
    } else if (colSlides.length > 1) {
      const inner = colSlides.map((s) => renderSlideSection(s)).join('\n');
      sectionBlocks.push(`        <section>\n${inner}\n        </section>`);
    }
  }

  const safeCustomCss = (doc.customCss ?? '').replace(/<\/style/gi, '/* style */');
  const baseTag = options?.baseHref ? `\n    <base href="${escapeHtml(options.baseHref)}" />` : '';
  const previewMode = Boolean(options?.previewMode);

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />${baseTag}
    <title>${escapeHtml(doc.title || 'Untitled Presentation')}</title>
    <link rel="stylesheet" href="${REVEAL_CDN_BASE}/dist/reset.css" />
    <link rel="stylesheet" href="${REVEAL_CDN_BASE}/dist/reveal.css" />
    <link rel="stylesheet" href="${REVEAL_CDN_BASE}/dist/theme/${theme}.css" id="reveal-theme" />
    <link rel="stylesheet" href="${REVEAL_CDN_BASE}/plugin/highlight/monokai.css" />
    <style>
      .agora-cols { display: grid; grid-template-columns: 1fr 1fr; gap: 1.5rem; align-items: start; text-align: left; }
      .reveal .mermaid svg { max-width: 100%; max-height: 66vh; height: auto; }
${safeCustomCss}
    </style>
  </head>
  <body>
    <div class="reveal">
      <div class="slides">
${sectionBlocks.join('\n')}
      </div>
    </div>
    <script src="${REVEAL_CDN_BASE}/dist/reveal.js"></script>
    <script src="${REVEAL_CDN_BASE}/plugin/markdown/markdown.js"></script>
    <script src="${REVEAL_CDN_BASE}/plugin/highlight/highlight.js"></script>
    <script src="${REVEAL_CDN_BASE}/plugin/notes/notes.js"></script>
    <script src="${REVEAL_MERMAID_CDN}"></script>
    <script>
      Reveal.initialize({
        hash: ${previewMode ? 'false' : 'true'},
        controls: true,
        controlsLayout: 'edges',
        progress: true,
        center: true,
        transition: '${transition}',
        plugins: [RevealMarkdown, RevealHighlight, RevealNotes, RevealMermaid]
      }).then(function() {
        var lastIndexH = (Reveal.getIndices && Reveal.getIndices().h) || 0;
        Reveal.on('slidechanged', function(ev) {
          if (typeof ev.indexh === 'number' && ev.indexh !== lastIndexH) {
            lastIndexH = ev.indexh;
            if ((ev.indexv || 0) !== 0 && new URLSearchParams(location.search).get('role') !== 'projection') {
              Reveal.slide(ev.indexh, 0);
              return;
            }
          }
          if (window.parent && window.parent !== window) {
            window.parent.postMessage({ type: 'agora-preview-slidechanged', h: ev.indexh, v: ev.indexv || 0 }, '*');
          }
        });
      });
      window.addEventListener('message', function(ev) {
        if (ev.data && ev.data.type === 'agora-editor-goto' && typeof Reveal !== 'undefined') {
          Reveal.slide(Number(ev.data.h) || 0, Number(ev.data.v) || 0);
        }
      });
    </script>
  </body>
</html>`;
}

/**
 * Creates a default 2D DeckDocument from existing SlideMetadata or a 4-direction starter template.
 */
export function createDefaultDeckDocument(
  title: string,
  existingSlides?: SlideMetadata[],
): DeckDocument {
  if (existingSlides && existingSlides.length > 0) {
    return {
      title: title || 'Untitled Presentation',
      theme: 'black',
      transition: 'slide',
      slides: existingSlides.map((s) => ({
        id: s.id,
        title: s.title,
        horizontalIndex: s.horizontalIndex,
        verticalIndex: s.verticalIndex,
        format: 'markdown',
        content: `# ${s.title}\n\nEdit this slide in **Markdown** or switch to **HTML**.`,
        isQaSlide: s.isQaSlide,
        ...(s.interaction && { interaction: s.interaction }),
      })),
    };
  }

  return {
    title: title || 'Untitled Presentation',
    theme: 'black',
    transition: 'slide',
    slides: [
      {
        id: 'slide-1',
        title: title || 'Welcome',
        horizontalIndex: 0,
        verticalIndex: 0,
        format: 'markdown',
        content: `# ${title || 'Welcome'}\n\nPress **→** for next topic or **↓** on stacked columns for deep dives.`,
      },
      {
        id: 'slide-2-1',
        title: 'Main Topic',
        horizontalIndex: 1,
        verticalIndex: 0,
        format: 'markdown',
        content:
          '## Main Topic\n\n- Key insight one\n- Key insight two\n\nPress **↓** for supporting details.',
      },
      {
        id: 'slide-2-2',
        title: 'Deep Dive (Vertical)',
        horizontalIndex: 1,
        verticalIndex: 1,
        format: 'markdown',
        content: '### Deep Dive\n\nThis is a vertical sub-slide stacked under **Main Topic**.',
      },
      {
        id: 'slide-qa',
        title: 'Audience Q&A',
        horizontalIndex: 2,
        verticalIndex: 0,
        format: 'markdown',
        content: '## Questions & Discussion\n\nScan the QR code to ask or upvote questions live.',
        isQaSlide: true,
      },
    ],
  };
}

function splitMarkdownNotes(rawMd: string): { content: string; notes?: string } {
  const lines = rawMd.split('\n');
  for (let i = 1; i < lines.length - 1; i++) {
    if (lines[i]!.trim().toLowerCase() === 'note:') {
      return {
        content: lines.slice(0, i).join('\n').trim(),
        notes:
          lines
            .slice(i + 1)
            .join('\n')
            .trim() || undefined,
      };
    }
  }
  return { content: rawMd.trim(), notes: undefined };
}

function isAsciiWhitespace(ch: string | undefined): boolean {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f';
}

function readNotesClassAttr(openTag: string): boolean {
  const lower = openTag.toLowerCase();
  let pos = 0;
  while (pos < lower.length) {
    const idx = lower.indexOf('class', pos);
    if (idx === -1) return false;
    pos = idx + 5;
    if (idx > 0 && !isAsciiWhitespace(lower[idx - 1])) continue;
    let cursor = pos;
    while (cursor < lower.length && isAsciiWhitespace(lower[cursor])) cursor++;
    if (lower[cursor] !== '=') continue;
    cursor++;
    while (cursor < lower.length && isAsciiWhitespace(lower[cursor])) cursor++;
    const quote = lower[cursor];
    let rawValue = '';
    if (quote === '"' || quote === "'") {
      const endQuote = lower.indexOf(quote, cursor + 1);
      if (endQuote === -1) return false;
      rawValue = lower.slice(cursor + 1, endQuote);
    } else {
      let end = cursor;
      while (end < lower.length && !isAsciiWhitespace(lower[end]) && lower[end] !== '>') end++;
      rawValue = lower.slice(cursor, end);
    }
    return rawValue
      .replaceAll('\t', ' ')
      .replaceAll('\n', ' ')
      .replaceAll('\r', ' ')
      .split(' ')
      .includes('notes');
  }
  return false;
}

function extractAsideNotes(inner: string): { content: string; notes?: string } {
  const lower = inner.toLowerCase();
  let out = '';
  let cursor = 0;
  let notes: string | undefined;

  while (cursor < inner.length) {
    const start = lower.indexOf('<aside', cursor);
    if (start === -1) {
      out += inner.slice(cursor);
      break;
    }
    const afterName = lower[start + 6];
    const hasBoundary = afterName === '>' || afterName === '/' || isAsciiWhitespace(afterName);
    const tagEnd = inner.indexOf('>', start + 6);
    if (!hasBoundary || tagEnd === -1) {
      out += inner.slice(cursor, start + 6);
      cursor = start + 6;
      continue;
    }
    const closeStart = lower.indexOf('</aside', tagEnd + 1);
    const closeEnd = closeStart === -1 ? -1 : inner.indexOf('>', closeStart + 7);
    if (closeStart === -1 || closeEnd === -1) {
      out += inner.slice(cursor, tagEnd + 1);
      cursor = tagEnd + 1;
      continue;
    }

    out += inner.slice(cursor, start);
    const openTag = inner.slice(start, tagEnd + 1);
    if (readNotesClassAttr(openTag)) {
      if (!notes) {
        const cleaned = stripHtmlFromText(inner.slice(tagEnd + 1, closeStart)).trim();
        if (cleaned) notes = cleaned;
      }
    } else {
      out += inner.slice(start, closeEnd + 1);
    }
    cursor = closeEnd + 1;
  }

  return { content: out.trim(), notes };
}

/**
 * Extracts an editable DeckDocument from an existing Reveal.js HTML presentation.
 */
export function extractDeckDocumentFromHtml(html: string, fallbackTitle: string): DeckDocument {
  const parsed = parseRevealDeckHtml(html);
  const themeMatch = html.match(/\/theme\/([a-z0-9-]+)\.css/i);
  const detectedTheme =
    themeMatch?.[1] && isValidRevealTheme(themeMatch[1]) ? themeMatch[1] : 'black';

  // Extract leaf <section> bodies in order matching parseRevealDeckHtml
  const leafBodies: Array<{ content: string; format: 'markdown' | 'html'; notes?: string }> = [];
  const sectionRegex = /<section\b([^>]*)>([\s\S]*?)<\/section>/gi;
  const cleanHtml = stripHtmlComments(html);

  // Collect innermost sections (those that do not contain another <section)
  for (const match of cleanHtml.matchAll(sectionRegex)) {
    const attrs = match[1] ?? '';
    const inner = match[2] ?? '';
    if (/<section\b/i.test(inner)) {
      continue;
    }
    const isMd = /data-markdown/i.test(attrs);
    const tplMatch = inner.match(/<textarea\b[^>]*>([\s\S]*?)<\/textarea>/i);
    if (isMd && tplMatch?.[1] !== undefined) {
      const { content, notes } = splitMarkdownNotes(tplMatch[1]);
      leafBodies.push({
        format: 'markdown',
        content,
        notes,
      });
    } else {
      const { content, notes } = extractAsideNotes(inner);
      leafBodies.push({
        format: 'html',
        content,
        notes,
      });
    }
  }

  const slides: EditorSlide[] = parsed.slides.map((meta, idx) => {
    const body = leafBodies[idx];
    return {
      id: meta.id,
      title: meta.title,
      horizontalIndex: meta.horizontalIndex,
      verticalIndex: meta.verticalIndex,
      format: body?.format ?? 'html',
      content: body?.content ?? `<h2>${escapeHtml(meta.title)}</h2>`,
      notes: body?.notes,
      isQaSlide: meta.isQaSlide,
      ...(meta.interaction && { interaction: meta.interaction }),
    };
  });

  return {
    title: parsed.title || fallbackTitle || 'Untitled Presentation',
    theme: detectedTheme,
    transition: 'slide',
    slides,
  };
}
