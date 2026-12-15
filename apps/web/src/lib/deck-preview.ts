import type { DeckDocument, EditorSlide, RevealTheme, RevealTransition } from '@agora/contracts';

const REVEAL_CDN = 'https://cdn.jsdelivr.net/npm/reveal.js@5.1.0';

function escapeAttr(raw: string | undefined): string {
  return String(raw ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function compactSlideCoordinates(
  slides: EditorSlide[],
  keepSlideId?: string,
): { slides: EditorSlide[]; selectedIndex: number } {
  const colsMap = new Map<number, EditorSlide[]>();
  for (const slide of slides) {
    const h = Math.max(0, Math.floor(Number(slide.horizontalIndex) || 0));
    const list = colsMap.get(h) ?? [];
    list.push({ ...slide });
    colsMap.set(h, list);
  }
  const nextSlides: EditorSlide[] = [];
  const sortedCols = Array.from(colsMap.keys()).sort((a, b) => a - b);
  sortedCols.forEach((colKey, compactH) => {
    const stack = (colsMap.get(colKey) ?? [])
      .slice()
      .sort((a, b) => (a.verticalIndex || 0) - (b.verticalIndex || 0));
    stack.forEach((slide, compactV) => {
      nextSlides.push({
        ...slide,
        horizontalIndex: compactH,
        verticalIndex: compactV,
      });
    });
  });

  let selectedIndex = 0;
  if (keepSlideId) {
    const found = nextSlides.findIndex((s) => s.id === keepSlideId);
    if (found >= 0) selectedIndex = found;
  }
  return { slides: nextSlides, selectedIndex };
}

function renderPreviewSection(slide: EditorSlide): string {
  const attrs = [
    `data-slide-id="${escapeAttr(slide.id)}"`,
    `data-title="${escapeAttr(slide.title)}"`,
  ];
  if (slide.backgroundColor) {
    attrs.push(`data-background-color="${escapeAttr(slide.backgroundColor)}"`);
  }
  if (slide.backgroundImage) {
    attrs.push(`data-background-image="${escapeAttr(slide.backgroundImage)}"`);
  }
  if (slide.transition) {
    attrs.push(`data-transition="${escapeAttr(slide.transition)}"`);
  }
  if (slide.isQaSlide) {
    attrs.push('data-component="audience-qa"');
  }
  if (slide.format === 'markdown') {
    const body = String(slide.content || '').replace(/<\/textarea/gi, '&lt;/textarea');
    const note = slide.notes
      ? `\n\nNote:\n${String(slide.notes).replace(/<\/textarea/gi, '&lt;/textarea')}`
      : '';
    return `<section ${attrs.join(' ')} data-markdown data-separator-notes="^Note:"><textarea data-template>\n${body}${note}\n</textarea></section>`;
  }
  const notes = slide.notes ? `<aside class="notes">${escapeAttr(slide.notes)}</aside>` : '';
  return `<section ${attrs.join(' ')}>${slide.content || ''}${notes}</section>`;
}

export function buildRevealPreviewHtml(
  presentationId: string,
  doc: DeckDocument,
  themes: readonly RevealTheme[],
  transitions: readonly RevealTransition[],
  targetH: number,
  targetV: number,
): string {
  const cols = new Map<number, EditorSlide[]>();
  for (const slide of doc.slides) {
    const col = cols.get(slide.horizontalIndex) ?? [];
    col.push(slide);
    cols.set(slide.horizontalIndex, col);
  }
  const blocks: string[] = [];
  for (const h of Array.from(cols.keys()).sort((a, b) => a - b)) {
    const stack = cols.get(h) ?? [];
    if (stack.length === 1 && stack[0]) {
      blocks.push(renderPreviewSection(stack[0]));
    } else {
      blocks.push(`<section>${stack.map(renderPreviewSection).join('')}</section>`);
    }
  }
  const safeCss = String(doc.customCss || '').replace(/<\/style/gi, '');
  const theme = themes.includes(doc.theme) ? doc.theme : 'black';
  const transition = transitions.includes(doc.transition) ? doc.transition : 'slide';

  return [
    `<!doctype html><html><head><meta charset="utf-8" /><base href="/deck/${encodeURIComponent(presentationId)}/" />`,
    `<link rel="stylesheet" href="${REVEAL_CDN}/dist/reset.css" />`,
    `<link rel="stylesheet" href="${REVEAL_CDN}/dist/reveal.css" />`,
    `<link rel="stylesheet" href="${REVEAL_CDN}/dist/theme/${theme}.css" />`,
    `<link rel="stylesheet" href="${REVEAL_CDN}/plugin/highlight/monokai.css" />`,
    `<style>.agora-cols{display:grid;grid-template-columns:1fr 1fr;gap:1.5rem;text-align:left;}.reveal .mermaid svg{max-width:100%;max-height:66vh;height:auto;}${safeCss}</style></head>`,
    `<body><div class="reveal"><div class="slides">${blocks.join('')}</div></div>`,
    `<script src="${REVEAL_CDN}/dist/reveal.js"></script>`,
    `<script src="${REVEAL_CDN}/plugin/markdown/markdown.js"></script>`,
    `<script src="${REVEAL_CDN}/plugin/highlight/highlight.js"></script>`,
    `<script src="${REVEAL_CDN}/plugin/notes/notes.js"></script>`,
    '<script src="https://cdn.jsdelivr.net/npm/reveal.js-mermaid-plugin@11.15.0/plugin/mermaid/mermaid.js"></script>',
    `<script>var lastIndexH=${targetH};Reveal.initialize({hash:false,controls:true,controlsLayout:"edges",progress:true,center:true,transition:"${transition}",plugins:[RevealMarkdown,RevealHighlight,RevealNotes,RevealMermaid]}).then(function(){Reveal.slide(${targetH},${targetV});Reveal.on("slidechanged",function(ev){if(typeof ev.indexh==="number"&&ev.indexh!==lastIndexH){lastIndexH=ev.indexh;if((ev.indexv||0)!==0){Reveal.slide(ev.indexh,0);return;}}window.parent.postMessage({type:"agora-preview-slidechanged",h:ev.indexh,v:ev.indexv||0},window.location.origin);});});`,
    'window.addEventListener("message",function(ev){if(ev.origin!==window.location.origin)return;if(ev.data&&ev.data.type==="agora-editor-goto"){lastIndexH=Number(ev.data.h)||0;Reveal.slide(lastIndexH,Number(ev.data.v)||0);}});</script>',
    '</body></html>',
  ].join('');
}
