import { type SlideInteraction, type SlideMetadata, stripHtmlFromText } from '@agora/contracts';
import { buildRatingPollOptions } from './rating-poll.js';

export interface ParseRevealSlidesResult {
  title?: string;
  slides: SlideMetadata[];
}

const NAMED_HTML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function decodeHtmlEntities(str: string): string {
  return str.replace(
    /&(?:#(\d{1,7})|#x([0-9a-fA-F]{1,6})|([a-zA-Z]{2,6}));/g,
    (full, dec?: string, hex?: string, named?: string) => {
      if (dec) {
        const code = Number.parseInt(dec, 10);
        return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
      }
      if (hex) {
        const code = Number.parseInt(hex, 16);
        return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
      }
      if (named) {
        return NAMED_HTML_ENTITIES[named.toLowerCase()] ?? full;
      }
      return full;
    },
  );
}

function stripHtml(str: string): string {
  let out = '';
  let inTag = false;
  for (const ch of str) {
    if (ch === '<') {
      inTag = true;
      continue;
    }
    if (ch === '>') {
      inTag = false;
      continue;
    }
    if (!inTag) {
      out += ch;
    }
  }
  return out.trim();
}

/**
 * Strips HTML comments in a fixpoint linear scan so nested or unclosed comment markers cannot survive.
 */
export function stripHtmlComments(html: string): string {
  let current = html;
  while (current.includes('<!--')) {
    let out = '';
    let idx = 0;
    while (idx < current.length) {
      const start = current.indexOf('<!--', idx);
      if (start === -1) {
        out += current.slice(idx);
        break;
      }
      out += current.slice(idx, start);
      const end = current.indexOf('-->', start + 4);
      if (end === -1) {
        break;
      }
      idx = end + 3;
    }
    if (out === current) {
      break;
    }
    current = out;
  }
  return current;
}

function getAttribute(tag: string, attr: string): string | undefined {
  const match = tag.match(
    new RegExp(`(?:^|\\s)${attr}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'),
  );
  if (!match) return undefined;
  return match[1] ?? match[2] ?? match[3];
}

export function normalizeSlideInteraction(value: unknown): SlideInteraction | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const { kind, prompt, question, options, multiple, binary, ratingScale } = value as Record<
    string,
    unknown
  >;
  if (kind === 'word-cloud' && typeof prompt === 'string') {
    const clean = stripHtmlFromText(prompt).trim();
    if (clean && clean.length <= 280) return { kind, prompt: clean };
  }
  if (typeof question !== 'string') return undefined;
  const clean = stripHtmlFromText(question).trim();
  if (!clean || clean.length > 280) return undefined;

  if (kind === 'rating') return normalizeRatingInteraction(clean, ratingScale);
  if (kind === 'poll') return normalizeChoiceInteraction(clean, options, multiple, binary);
  return undefined;
}

function normalizeRatingInteraction(
  question: string,
  value: unknown,
): SlideInteraction | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const { min, max, minLabel, maxLabel } = value as Record<string, unknown>;
  if (typeof min !== 'number' || typeof max !== 'number') return undefined;
  try {
    const built = buildRatingPollOptions({
      min,
      max,
      minLabel: typeof minLabel === 'string' ? stripHtmlFromText(minLabel).trim() : undefined,
      maxLabel: typeof maxLabel === 'string' ? stripHtmlFromText(maxLabel).trim() : undefined,
    });
    if (built.options.every((option) => (option.label?.length ?? 0) <= 120)) {
      return { kind: 'rating', question, ratingScale: built.ratingScale };
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function normalizeChoiceInteraction(
  question: string,
  options: unknown,
  multiple: unknown,
  binary: unknown,
): SlideInteraction | undefined {
  if (!Array.isArray(options)) return undefined;
  const labels = options.map((option) =>
    typeof option === 'string' ? stripHtmlFromText(option).trim() : '',
  );
  if (labels.length < 2 || labels.length > 10 || (binary === true && labels.length !== 2)) {
    return undefined;
  }
  if (labels.some((label) => !label || label.length > 120)) return undefined;
  if (new Set(labels.map((label) => label.toLowerCase())).size !== labels.length) return undefined;
  return {
    kind: 'poll',
    question,
    options: labels,
    multiple: binary !== true && multiple === true,
    ...(binary === true && { binary: true }),
  };
}

function readSlideInteraction(tag: string): SlideInteraction | undefined {
  const raw = getAttribute(tag, 'data-agora-interaction');
  if (!raw) return undefined;
  try {
    return normalizeSlideInteraction(JSON.parse(decodeHtmlEntities(raw)));
  } catch {
    return undefined;
  }
}

interface SectionToken {
  tag: string;
  content: string;
  children: SectionToken[];
}

/**
 * Parses a Reveal.js index.html document and extracts horizontal & vertical slide metadata.
 * Pure TypeScript implementation without DOM, jsdom, or platform dependencies.
 */
export function parseRevealDeckHtml(html: string, presentationId = ''): ParseRevealSlidesResult {
  const titleMatch = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  let docTitle = titleMatch ? decodeHtmlEntities(stripHtml(titleMatch[1] ?? '')).trim() : undefined;

  // Remove HTML comments
  const clean = stripHtmlComments(html);

  // Extract sections hierarchically
  const tagRegex = /(<\/?section\b[^>]*>)/gi;
  const stack: {
    tag: string;
    startContentIndex: number;
    children: SectionToken[];
  }[] = [];
  const topLevelSections: SectionToken[] = [];

  for (const match of clean.matchAll(tagRegex)) {
    const fullTag = match[0];
    const isClosing = fullTag.startsWith('</');
    const matchIndex = match.index ?? 0;

    if (!isClosing) {
      stack.push({
        tag: fullTag,
        startContentIndex: matchIndex + fullTag.length,
        children: [],
      });
    } else if (stack.length > 0) {
      const popped = stack.pop()!;
      const content = clean.slice(popped.startContentIndex, matchIndex);
      const node: SectionToken = {
        tag: popped.tag,
        content,
        children: popped.children,
      };

      if (stack.length === 0) {
        topLevelSections.push(node);
      } else {
        stack[stack.length - 1]!.children.push(node);
      }
    }
  }

  // Handle unclosed sections if HTML was truncated
  while (stack.length > 0) {
    const popped = stack.pop()!;
    const content = clean.slice(popped.startContentIndex);
    const node: SectionToken = {
      tag: popped.tag,
      content,
      children: popped.children,
    };
    if (stack.length === 0) {
      topLevelSections.push(node);
    } else {
      stack[stack.length - 1]!.children.push(node);
    }
  }

  const slides: SlideMetadata[] = [];
  let order = 0;

  function extractHeading(content: string): string | undefined {
    const headingMatch = content.match(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/i);
    if (!headingMatch) return undefined;
    const cleanHeading = decodeHtmlEntities(stripHtml(headingMatch[1] ?? '')).trim();
    return cleanHeading || undefined;
  }

  function resolveSlide(
    tag: string,
    content: string,
    h: number,
    v: number,
    currentOrder: number,
  ): SlideMetadata {
    const dataSlideId = getAttribute(tag, 'data-slide-id');
    const idAttr = getAttribute(tag, 'id');
    const fallbackId = `slide-${currentOrder + 1}`;
    const id = dataSlideId?.trim() || idAttr?.trim() || fallbackId;

    const dataTitle = getAttribute(tag, 'data-title') ?? getAttribute(tag, 'data-slide-title');
    const heading = extractHeading(content);
    const fallbackTitle = `Slide ${currentOrder + 1}`;
    const title = dataTitle?.trim() || heading || fallbackTitle;

    const dataComp = getAttribute(tag, 'data-component');
    const hasQa =
      dataComp === 'audience-qa' || /data-component\s*=\s*["']audience-qa["']/i.test(content);

    const interaction = readSlideInteraction(tag);
    return {
      id,
      presentationId,
      title,
      horizontalIndex: h,
      verticalIndex: v,
      order: currentOrder,
      isQaSlide: hasQa || undefined,
      ...(interaction && { interaction }),
    };
  }

  for (let h = 0; h < topLevelSections.length; h++) {
    const section = topLevelSections[h]!;
    if (section.children.length === 0) {
      slides.push(resolveSlide(section.tag, section.content, h, 0, order++));
    } else {
      for (let v = 0; v < section.children.length; v++) {
        const child = section.children[v]!;
        slides.push(resolveSlide(child.tag, child.content, h, v, order++));
      }
    }
  }

  // Fallback if no <section> elements found
  if (slides.length === 0) {
    slides.push({
      id: 'slide-1',
      presentationId,
      title: docTitle || 'Slide 1',
      horizontalIndex: 0,
      verticalIndex: 0,
      order: 0,
    });
  }

  if (!docTitle) {
    docTitle = slides[0]?.title || 'Untitled Presentation';
  }

  return {
    title: docTitle,
    slides,
  };
}
