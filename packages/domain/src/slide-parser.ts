import type { SlideMetadata } from '@agora/contracts';

export interface ParseRevealSlidesResult {
  title?: string;
  slides: SlideMetadata[];
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)));
}

function stripHtml(str: string): string {
  return str.replace(/<[^>]+>/g, '').trim();
}

function getAttribute(tag: string, attr: string): string | undefined {
  const match = tag.match(
    new RegExp(`(?:^|\\s)${attr}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'),
  );
  if (!match) return undefined;
  return match[1] ?? match[2] ?? match[3];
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
  const clean = html.replace(/<!--[\s\S]*?-->/g, '');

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

    return {
      id,
      presentationId,
      title,
      horizontalIndex: h,
      verticalIndex: v,
      order: currentOrder,
      isQaSlide: hasQa || undefined,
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
