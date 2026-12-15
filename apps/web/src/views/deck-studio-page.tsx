import type {
  DeckDocument,
  EditorSlide,
  Presentation,
  PresentationSession,
  RevealTheme,
  RevealTransition,
  SlideInteraction,
} from '@agora/contracts';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Copy,
  ExternalLink,
  ImagePlus,
  Play,
  Plus,
  Save,
  Trash2,
} from 'lucide-react';
import { type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DeckEditorBootstrap } from '../bootstrap';
import { ThemeToggle } from '../components/theme/theme-toggle';
import { Badge } from '../components/ui/badge';
import { Button, buttonVariants } from '../components/ui/button';
import { Input, Label, Select, Textarea } from '../components/ui/fields';
import { buildRevealPreviewHtml, compactSlideCoordinates } from '../lib/deck-preview';
import { cn, normalizeAdminToken, stripTrailingSlashes } from '../lib/utils';

interface UploadedDeckImage {
  filename: string;
  relativePath: string;
  url: string;
}

type InteractionChoice = '' | 'poll' | 'multiple' | 'binary' | 'rating' | 'word-cloud' | 'qa';

function deriveInteractionChoice(slide: EditorSlide | undefined): InteractionChoice {
  if (!slide) return '';
  const interaction = slide.interaction;
  if (interaction?.kind === 'poll') {
    if (interaction.binary) return 'binary';
    if (interaction.multiple) return 'multiple';
    return 'poll';
  }
  if (interaction?.kind === 'rating') return 'rating';
  if (interaction?.kind === 'word-cloud') return 'word-cloud';
  if (slide.isQaSlide) return 'qa';
  return '';
}

function capitalize(str: string): string {
  return str ? `${str[0]!.toUpperCase()}${str.slice(1)}` : '';
}

function escapeHtmlAttr(str: string): string {
  return str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function DeckStudioPage({
  presentation,
  themes,
  transitions,
  localDevToken,
  accessEmail,
  publicOrigin: rawPublicOrigin,
}: Omit<DeckEditorBootstrap, 'page'>) {
  const publicOrigin = stripTrailingSlashes(rawPublicOrigin);
  const [adminToken, setAdminToken] = useState<string>(() => localDevToken || '');

  const [doc, setDoc] = useState<DeckDocument>(() => ({
    title: presentation.title || 'Untitled Presentation',
    theme: 'black',
    transition: 'slide',
    customCss: '',
    slides: [
      {
        id: 'slide-1',
        title: presentation.title || 'Cover',
        horizontalIndex: 0,
        verticalIndex: 0,
        format: 'markdown',
        content: `# ${presentation.title || 'Untitled Presentation'}`,
      },
    ],
  }));
  const [uploadedImages, setUploadedImages] = useState<UploadedDeckImage[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [deckLoaded, setDeckLoaded] = useState(false);
  const [promptDraft, setPromptDraft] = useState('');
  const [optionsDraft, setOptionsDraft] = useState('');
  const [saveStatus, setSaveStatus] = useState<{ text: string; kind: '' | 'ok' | 'error' }>({
    text: 'Ready',
    kind: '',
  });
  const [previewSrcDoc, setPreviewSrcDoc] = useState('');

  const previewFrameRef = useRef<HTMLIFrameElement>(null);
  const contentAreaRef = useRef<HTMLTextAreaElement>(null);
  const imgInputRef = useRef<HTMLInputElement>(null);
  const tokenRef = useRef(adminToken);
  tokenRef.current = adminToken;
  const docRef = useRef(doc);
  docRef.current = doc;
  const deckLoadedRef = useRef(deckLoaded);
  deckLoadedRef.current = deckLoaded;

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const queryToken = normalizeAdminToken(
      new URLSearchParams(window.location.search).get('token'),
    );
    const resolved = queryToken || localDevToken || '';
    if (resolved) {
      setAdminToken(resolved);
    }
  }, [localDevToken]);

  const editorApi = useCallback(
    async <T,>(path: string, options: RequestInit = {}): Promise<T> => {
      const headers = new Headers(options.headers);
      const token = normalizeAdminToken(tokenRef.current);
      if (!accessEmail && token) {
        headers.set('x-admin-token', token);
      }
      if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      const res = await fetch(`/api/v1${path}`, { ...options, headers });
      const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
      if (!res.ok) {
        throw new Error(data.error || `Request failed (${res.status})`);
      }
      return data;
    },
    [accessEmail],
  );

  const loadEditorState = useCallback(async () => {
    setDeckLoaded(false);
    setSaveStatus({ text: 'Loading deck...', kind: '' });
    try {
      const res = await editorApi<{ document: DeckDocument; images?: UploadedDeckImage[] }>(
        `/presentations/${encodeURIComponent(presentation.id)}/editor`,
      );
      const compacted = compactSlideCoordinates(res.document.slides);
      setDoc({ ...res.document, slides: compacted.slides });
      setUploadedImages(res.images ?? []);
      setSelectedIndex(0);
      setDeckLoaded(true);
      setSaveStatus({ text: 'Loaded', kind: 'ok' });
    } catch (err) {
      setDeckLoaded(false);
      setSaveStatus({
        text: err instanceof Error ? err.message : 'Failed to load deck',
        kind: 'error',
      });
    }
  }, [editorApi, presentation.id]);

  useEffect(() => {
    void loadEditorState();
  }, [loadEditorState]);

  const currentSlide = doc.slides[selectedIndex] ?? doc.slides[0];

  useEffect(() => {
    const timer = setTimeout(() => {
      const h = currentSlide?.horizontalIndex ?? 0;
      const v = currentSlide?.verticalIndex ?? 0;
      setPreviewSrcDoc(buildRevealPreviewHtml(presentation.id, doc, themes, transitions, h, v));
    }, 220);
    return () => clearTimeout(timer);
  }, [
    doc,
    currentSlide?.horizontalIndex,
    currentSlide?.verticalIndex,
    presentation.id,
    themes,
    transitions,
  ]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (
        event.origin !== window.location.origin ||
        event.source !== previewFrameRef.current?.contentWindow
      ) {
        return;
      }
      const payload = event.data as { type?: string; h?: number; v?: number } | null;
      if (payload?.type === 'agora-preview-slidechanged') {
        const idx = docRef.current.slides.findIndex(
          (s) => s.horizontalIndex === payload.h && s.verticalIndex === payload.v,
        );
        if (idx >= 0) setSelectedIndex(idx);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const saveDeck = useCallback(async (): Promise<boolean> => {
    if (!deckLoadedRef.current) {
      setSaveStatus({ text: 'Load the deck before saving.', kind: 'error' });
      return false;
    }
    setSaveStatus({ text: 'Saving...', kind: '' });
    try {
      const res = await editorApi<{ document: DeckDocument; presentation?: Presentation }>(
        `/presentations/${encodeURIComponent(presentation.id)}/editor`,
        {
          method: 'PUT',
          body: JSON.stringify(docRef.current),
        },
      );
      const keepId = docRef.current.slides[selectedIndex]?.id;
      const compacted = compactSlideCoordinates(res.document.slides, keepId);
      setDoc({ ...res.document, slides: compacted.slides });
      setSelectedIndex(compacted.selectedIndex);
      setSaveStatus({
        text: `Saved (rev ${res.presentation?.revision ?? ''})`,
        kind: 'ok',
      });
      return true;
    } catch (err) {
      setSaveStatus({
        text: `Save failed: ${err instanceof Error ? err.message : 'Save error'}`,
        kind: 'error',
      });
      return false;
    }
  }, [editorApi, presentation.id, selectedIndex]);

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void saveDeck();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [saveDeck]);

  const updateCurrentSlide = (updater: (slide: EditorSlide) => EditorSlide) => {
    setDoc((prev) => {
      const nextSlides = prev.slides.map((s, idx) => (idx === selectedIndex ? updater(s) : s));
      return { ...prev, slides: nextSlides };
    });
  };

  const columns = useMemo(() => {
    const map = new Map<number, Array<{ slide: EditorSlide; index: number }>>();
    doc.slides.forEach((slide, index) => {
      const list = map.get(slide.horizontalIndex) ?? [];
      list.push({ slide, index });
      map.set(slide.horizontalIndex, list);
    });
    return Array.from(map.entries()).sort(([a], [b]) => a - b);
  }, [doc.slides]);

  const handleSelectSlide = (idx: number) => {
    setSelectedIndex(idx);
    const target = doc.slides[idx];
    if (target) {
      previewFrameRef.current?.contentWindow?.postMessage(
        { type: 'agora-editor-goto', h: target.horizontalIndex, v: target.verticalIndex },
        window.location.origin,
      );
    }
  };

  const handleAddHorizontal = () => {
    const insertH = currentSlide ? currentSlide.horizontalIndex + 1 : 0;
    const newId = `slide-${doc.slides.length + 1}`;
    const shifted = doc.slides.map((s) =>
      s.horizontalIndex >= insertH ? { ...s, horizontalIndex: s.horizontalIndex + 1 } : s,
    );
    const created: EditorSlide = {
      id: newId,
      title: 'New Slide',
      horizontalIndex: insertH,
      verticalIndex: 0,
      format: 'markdown',
      content: '## New Slide\n\nAdd your content here.',
    };
    const compacted = compactSlideCoordinates([...shifted, created], newId);
    setDoc((prev) => ({ ...prev, slides: compacted.slides }));
    setSelectedIndex(compacted.selectedIndex);
  };

  const handleAddVertical = () => {
    const h = currentSlide?.horizontalIndex ?? 0;
    const insertV = currentSlide ? currentSlide.verticalIndex + 1 : 0;
    const newId = `slide-${doc.slides.length + 1}`;
    const shifted = doc.slides.map((s) =>
      s.horizontalIndex === h && s.verticalIndex >= insertV
        ? { ...s, verticalIndex: s.verticalIndex + 1 }
        : s,
    );
    const created: EditorSlide = {
      id: newId,
      title: 'Sub-slide',
      horizontalIndex: h,
      verticalIndex: insertV,
      format: 'markdown',
      content: '### Sub-slide\n\nVertical stack detail.',
    };
    const compacted = compactSlideCoordinates([...shifted, created], newId);
    setDoc((prev) => ({ ...prev, slides: compacted.slides }));
    setSelectedIndex(compacted.selectedIndex);
  };

  const handleDuplicateSlide = () => {
    if (!currentSlide) return;
    const copyId = `${currentSlide.id}-copy`;
    const shifted = doc.slides.map((s) =>
      s.horizontalIndex === currentSlide.horizontalIndex &&
      s.verticalIndex > currentSlide.verticalIndex
        ? { ...s, verticalIndex: s.verticalIndex + 1 }
        : s,
    );
    const copy: EditorSlide = {
      ...currentSlide,
      id: copyId,
      title: `${currentSlide.title} (Copy)`,
      verticalIndex: currentSlide.verticalIndex + 1,
    };
    const compacted = compactSlideCoordinates([...shifted, copy], copyId);
    setDoc((prev) => ({ ...prev, slides: compacted.slides }));
    setSelectedIndex(compacted.selectedIndex);
  };

  const handleDeleteSlide = () => {
    if (doc.slides.length <= 1) {
      setSaveStatus({ text: 'A presentation needs at least one slide.', kind: 'error' });
      return;
    }
    const remaining = doc.slides.filter((_, idx) => idx !== selectedIndex);
    const compacted = compactSlideCoordinates(remaining);
    setDoc((prev) => ({ ...prev, slides: compacted.slides }));
    setSelectedIndex(Math.min(selectedIndex, compacted.slides.length - 1));
  };

  const handleMoveSelected = (dh: number, dv: number) => {
    if (!currentSlide) return;
    const cloned = doc.slides.map((s) => ({ ...s }));
    const cur = cloned[selectedIndex];
    if (!cur) return;

    if (dv !== 0) {
      const stack = cloned.filter((s) => s.horizontalIndex === cur.horizontalIndex);
      const pos = stack.indexOf(cur);
      const target = stack[pos + dv];
      if (!target) return;
      const tmp = cur.verticalIndex;
      cur.verticalIndex = target.verticalIndex;
      target.verticalIndex = tmp;
    } else if (dh !== 0) {
      const targetH = cur.horizontalIndex + dh;
      if (targetH < 0) return;
      const targetStack = cloned.filter((s) => s.horizontalIndex === targetH);
      if (targetStack.length === 0) return;
      cur.horizontalIndex = targetH;
      cur.verticalIndex = targetStack.length;
    }
    const compacted = compactSlideCoordinates(cloned, cur.id);
    setDoc((prev) => ({ ...prev, slides: compacted.slides }));
    setSelectedIndex(compacted.selectedIndex);
  };

  const stepPreview = (direction: 'left' | 'right' | 'up' | 'down') => {
    const win = previewFrameRef.current?.contentWindow as
      | (Window & { Reveal?: Record<string, () => void> })
      | null
      | undefined;
    win?.Reveal?.[direction]?.();
  };

  const insertSnippet = (snippet: string) => {
    const el = contentAreaRef.current;
    const currentText = currentSlide?.content ?? '';
    const start = el?.selectionStart ?? currentText.length;
    const end = el?.selectionEnd ?? currentText.length;
    const nextContent = `${currentText.slice(0, start)}${snippet}${currentText.slice(end)}`;
    updateCurrentSlide((s) => ({ ...s, content: nextContent }));
  };

  const handleSnippetButton = (kind: 'heading' | 'bullets' | 'code' | 'fragment' | 'cols') => {
    const isMd = !currentSlide || currentSlide.format === 'markdown';
    const snippets: Record<typeof kind, string> = {
      heading: isMd ? '\n## Section Heading\n' : '\n<h2>Section Heading</h2>\n',
      bullets: isMd
        ? '\n- Point one\n- Point two\n'
        : '\n<ul><li>Point one</li><li>Point two</li></ul>\n',
      code: isMd
        ? '\n```ts\nconst agora = true;\n```\n'
        : '\n<pre><code>const agora = true;</code></pre>\n',
      fragment: isMd
        ? '\nAppears step-by-step <!-- .element: class="fragment" -->\n'
        : '\n<p class="fragment">Appears step-by-step</p>\n',
      cols: '\n<div class="agora-cols">\n  <div><h3>Left</h3><p>Column 1</p></div>\n  <div><h3>Right</h3><p>Column 2</p></div>\n</div>\n',
    };
    insertSnippet(snippets[kind]);
  };

  const handleContentKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Tab') {
      event.preventDefault();
      insertSnippet('  ');
    }
  };

  const handleImageUpload = async (file: File) => {
    const targetSlideId = currentSlide?.id;
    const targetIndex = selectedIndex;
    setSaveStatus({ text: 'Uploading image...', kind: '' });
    try {
      const fd = new FormData();
      fd.append('file', file);
      const uploaded = await editorApi<UploadedDeckImage>(
        `/presentations/${encodeURIComponent(presentation.id)}/deck-assets`,
        {
          method: 'POST',
          body: fd,
        },
      );
      setUploadedImages((prev) => [...prev, uploaded]);
      setDoc((prev) => {
        const idx = targetSlideId
          ? prev.slides.findIndex((s) => s.id === targetSlideId)
          : targetIndex;
        const resolvedIdx = idx >= 0 ? idx : targetIndex;
        const targetSlide = prev.slides[resolvedIdx];
        if (!targetSlide) return prev;
        const isMd = targetSlide.format === 'markdown';
        const snippet = isMd
          ? `\n![${file.name}](${uploaded.relativePath})\n`
          : `\n<img src="${uploaded.relativePath}" alt="${escapeHtmlAttr(file.name)}" />\n`;
        const el = contentAreaRef.current;
        const isStillFocused = targetSlide.id === docRef.current.slides[selectedIndex]?.id;
        const curText = targetSlide.content ?? '';
        const start = isStillFocused && el ? (el.selectionStart ?? curText.length) : curText.length;
        const end = isStillFocused && el ? (el.selectionEnd ?? curText.length) : curText.length;
        const nextContent = `${curText.slice(0, start)}${snippet}${curText.slice(end)}`;
        return {
          ...prev,
          slides: prev.slides.map((s, i) =>
            i === resolvedIdx ? { ...s, content: nextContent } : s,
          ),
        };
      });
      setSaveStatus({ text: `Uploaded ${uploaded.filename}`, kind: 'ok' });
    } catch (err) {
      setSaveStatus({
        text: `Image upload failed: ${err instanceof Error ? err.message : 'Upload error'}`,
        kind: 'error',
      });
    }
  };

  const handleLaunchSession = async () => {
    const saved = await saveDeck();
    if (!saved) return;
    try {
      const session = await editorApi<PresentationSession & { presenterToken: string }>(
        `/presentations/${encodeURIComponent(presentation.id)}/sessions`,
        {
          method: 'POST',
          body: JSON.stringify({ status: 'live' }),
        },
      );
      window.location.assign(
        `${publicOrigin}/projector/${encodeURIComponent(session.id)}?token=${encodeURIComponent(session.presenterToken)}`,
      );
    } catch (err) {
      setSaveStatus({
        text: `Failed to start session: ${err instanceof Error ? err.message : 'Error'}`,
        kind: 'error',
      });
    }
  };

  const interactionChoice = deriveInteractionChoice(currentSlide);
  const currentInteraction = currentSlide?.interaction;
  const interactionPromptValue =
    currentInteraction?.kind === 'word-cloud'
      ? currentInteraction.prompt
      : (currentInteraction?.question ?? '');
  const interactionOptionsValue =
    currentInteraction?.kind === 'poll' ? currentInteraction.options.join('\n') : '';

  useEffect(() => {
    setPromptDraft(interactionPromptValue);
    setOptionsDraft(interactionOptionsValue);
  }, [interactionPromptValue, interactionOptionsValue]);

  const ratingScale =
    currentInteraction?.kind === 'rating'
      ? currentInteraction.ratingScale
      : { min: 1, max: 5, minLabel: '', maxLabel: '' };

  const applyInteraction = (
    choice: InteractionChoice,
    overrides?: {
      prompt?: string;
      optionsText?: string;
      min?: number;
      max?: number;
      minLabel?: string;
      maxLabel?: string;
    },
  ) => {
    const rawPrompt = overrides?.prompt ?? promptDraft;
    const rawOptionsText =
      overrides?.optionsText ??
      (choice === 'binary' && !optionsDraft.trim() ? 'Yes\nNo' : optionsDraft);
    if (overrides?.prompt !== undefined) setPromptDraft(rawPrompt);
    if (overrides?.optionsText !== undefined || (choice === 'binary' && !optionsDraft.trim())) {
      setOptionsDraft(rawOptionsText);
    }

    const prompt = rawPrompt.trim();
    const parsedOptions = rawOptionsText
      .split('\n')
      .map((item) => item.trim())
      .filter(Boolean);

    updateCurrentSlide((slide) => {
      let nextInteraction: SlideInteraction | undefined;
      if (choice === 'poll' || choice === 'multiple' || choice === 'binary') {
        nextInteraction = {
          kind: 'poll',
          question: prompt,
          options: parsedOptions,
          multiple: choice === 'multiple',
          binary: choice === 'binary',
        };
      } else if (choice === 'rating') {
        nextInteraction = {
          kind: 'rating',
          question: prompt,
          ratingScale: {
            min: overrides?.min ?? ratingScale?.min ?? 1,
            max: overrides?.max ?? ratingScale?.max ?? 5,
            minLabel: overrides?.minLabel ?? ratingScale?.minLabel ?? '',
            maxLabel: overrides?.maxLabel ?? ratingScale?.maxLabel ?? '',
          },
        };
      } else if (choice === 'word-cloud') {
        nextInteraction = {
          kind: 'word-cloud',
          prompt,
        };
      }
      return {
        ...slide,
        isQaSlide: choice === 'qa',
        interaction: nextInteraction,
      };
    });
  };

  const viewDeckHref = `${publicOrigin}/deck/${encodeURIComponent(presentation.id)}/index.html`;

  return (
    <div className="grid h-dvh grid-rows-[auto_1fr] overflow-hidden bg-background text-foreground max-lg:h-auto max-lg:overflow-auto">
      <header className="flex flex-wrap items-center gap-2 border-b border-border bg-card px-3 py-2">
        <a href="/admin" className={cn(buttonVariants({ variant: 'outline', size: 'xs' }))}>
          <ArrowLeft className="h-3 w-3" aria-hidden="true" />
          Admin
        </a>
        <Input
          id="deck-title"
          aria-label="Presentation title"
          value={doc.title}
          onChange={(e) => setDoc((prev) => ({ ...prev, title: e.target.value }))}
          className="h-8 min-w-44 max-w-xs flex-1 font-semibold"
        />

        <div className="flex items-center gap-1.5">
          <Label htmlFor="deck-theme" className="text-[11px] text-muted-foreground">
            Theme
          </Label>
          <Select
            id="deck-theme"
            aria-label="Reveal.js theme"
            value={doc.theme}
            onChange={(e) => setDoc((prev) => ({ ...prev, theme: e.target.value as RevealTheme }))}
            className="h-8 w-28"
          >
            {themes.map((t) => (
              <option key={t} value={t}>
                {capitalize(t)}
              </option>
            ))}
          </Select>
        </div>

        <div className="flex items-center gap-1.5">
          <Label htmlFor="deck-transition" className="text-[11px] text-muted-foreground">
            Transition
          </Label>
          <Select
            id="deck-transition"
            aria-label="Slide transition"
            value={doc.transition}
            onChange={(e) =>
              setDoc((prev) => ({ ...prev, transition: e.target.value as RevealTransition }))
            }
            className="h-8 w-26"
          >
            {transitions.map((tr) => (
              <option key={tr} value={tr}>
                {capitalize(tr)}
              </option>
            ))}
          </Select>
        </div>

        {accessEmail ? (
          <Badge variant="outline" title="Authenticated via Cloudflare Access">
            {accessEmail}
          </Badge>
        ) : (
          <div className="flex items-center gap-1">
            <Input
              id="editor-admin-token"
              type="password"
              aria-label="Admin token"
              value={adminToken}
              onChange={(e) => setAdminToken(e.target.value)}
              placeholder="Admin token"
              className="h-8 w-32"
            />
            <Button
              type="button"
              id="btn-apply-token"
              variant="outline"
              size="xs"
              onClick={() => void loadEditorState()}
            >
              Load
            </Button>
          </div>
        )}

        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <span
            id="save-status"
            aria-live="polite"
            className={cn(
              'text-[11px] font-medium',
              saveStatus.kind === 'error'
                ? 'text-destructive'
                : saveStatus.kind === 'ok'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-muted-foreground',
            )}
          >
            {saveStatus.text}
          </span>
          <ThemeToggle />
          <Button
            type="button"
            id="btn-save-deck"
            size="sm"
            disabled={!deckLoaded}
            onClick={() => void saveDeck()}
          >
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            Save Deck
          </Button>
          <a
            id="link-view-deck"
            href={viewDeckHref}
            target="_blank"
            rel="noopener noreferrer"
            className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}
          >
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            Present Deck
          </a>
          <Button
            type="button"
            id="btn-launch-session"
            variant="success"
            size="sm"
            disabled={!deckLoaded}
            onClick={() => void handleLaunchSession()}
          >
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            Start Live Session
          </Button>
        </div>
      </header>

      <main className="grid min-h-0 grid-cols-[290px_minmax(0,1fr)_340px] max-lg:grid-cols-1">
        <section
          aria-label="2D Slide Matrix"
          className="flex min-h-0 flex-col border-r border-border bg-card"
        >
          <div className="flex flex-col gap-2 border-b border-border p-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                2D Slide Grid (4-Direction)
              </h2>
              <Badge id="slide-count-label" variant="secondary">
                {doc.slides.length} {doc.slides.length === 1 ? 'slide' : 'slides'}
              </Badge>
            </div>
            <div className="flex flex-wrap gap-1">
              <Button
                type="button"
                id="btn-add-h"
                variant="outline"
                size="xs"
                onClick={handleAddHorizontal}
                title="Add horizontal slide column"
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
                Slide &rarr;
              </Button>
              <Button
                type="button"
                id="btn-add-v"
                variant="outline"
                size="xs"
                onClick={handleAddVertical}
                title="Add vertical sub-slide below current"
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
                Sub-slide &darr;
              </Button>
              <Button
                type="button"
                id="btn-dup-slide"
                variant="outline"
                size="xs"
                onClick={handleDuplicateSlide}
                title="Duplicate selected slide"
              >
                <Copy className="h-3 w-3" aria-hidden="true" />
              </Button>
              <Button
                type="button"
                id="btn-del-slide"
                variant="destructive"
                size="xs"
                onClick={handleDeleteSlide}
                title="Delete selected slide"
              >
                <Trash2 className="h-3 w-3" aria-hidden="true" />
              </Button>
            </div>
            <div aria-label="Move selected slide" className="flex items-center gap-1">
              <span className="mr-1 text-[10px] font-medium text-muted-foreground">Move:</span>
              <Button
                type="button"
                id="btn-move-left"
                variant="outline"
                size="xs"
                onClick={() => handleMoveSelected(-1, 0)}
                title="Move slide left"
              >
                <ArrowLeft className="h-3 w-3" aria-hidden="true" />
              </Button>
              <Button
                type="button"
                id="btn-move-up"
                variant="outline"
                size="xs"
                onClick={() => handleMoveSelected(0, -1)}
                title="Move slide up in stack"
              >
                <ArrowUp className="h-3 w-3" aria-hidden="true" />
              </Button>
              <Button
                type="button"
                id="btn-move-down"
                variant="outline"
                size="xs"
                onClick={() => handleMoveSelected(0, 1)}
                title="Move slide down in stack"
              >
                <ArrowDown className="h-3 w-3" aria-hidden="true" />
              </Button>
              <Button
                type="button"
                id="btn-move-right"
                variant="outline"
                size="xs"
                onClick={() => handleMoveSelected(1, 0)}
                title="Move slide right"
              >
                <ArrowRight className="h-3 w-3" aria-hidden="true" />
              </Button>
            </div>
          </div>

          <section
            id="grid-container"
            aria-label="2D slide layout"
            className="flex flex-1 items-start gap-2 overflow-auto p-2.5"
          >
            {columns.map(([colH, items]) => (
              <div
                key={colH}
                className="flex w-32 shrink-0 flex-col gap-1.5 rounded-lg border border-border bg-secondary/35 p-1.5"
              >
                <div className="flex items-center justify-between px-1 text-[10px] font-semibold text-muted-foreground">
                  <span>Col {colH + 1}</span>
                  <span>
                    {items.length} {items.length === 1 ? 'row' : 'rows'}
                  </span>
                </div>
                {items.map(({ slide, index }) => {
                  const active = index === selectedIndex;
                  const kind = slide.interaction?.kind;
                  const interactionLabel =
                    kind === 'poll' || kind === 'rating'
                      ? 'Poll'
                      : kind === 'word-cloud'
                        ? 'Cloud'
                        : slide.isQaSlide
                          ? 'Q&A'
                          : '';

                  return (
                    <button
                      key={`${slide.id}-${index}`}
                      type="button"
                      onClick={() => handleSelectSlide(index)}
                      className={cn(
                        'grid w-full cursor-pointer gap-1 rounded-md border p-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-ring',
                        active
                          ? 'border-primary bg-primary/12 shadow-2xs'
                          : 'border-border bg-card hover:bg-secondary/70',
                      )}
                    >
                      <span className="font-mono text-[10px] font-semibold text-primary">
                        ({slide.horizontalIndex}, {slide.verticalIndex})
                      </span>
                      <span className="truncate text-xs font-medium">
                        {slide.title || 'Untitled'}
                      </span>
                      <span className="flex flex-wrap gap-1">
                        <Badge variant="outline" className="px-1 py-0 text-[9px]">
                          {slide.format}
                        </Badge>
                        {interactionLabel ? (
                          <Badge variant="success" className="px-1 py-0 text-[9px]">
                            {interactionLabel}
                          </Badge>
                        ) : null}
                      </span>
                    </button>
                  );
                })}
              </div>
            ))}
          </section>
        </section>

        <section aria-label="Live Reveal.js Preview" className="flex min-h-0 flex-col bg-zinc-950">
          <div className="flex items-center justify-between gap-2 border-b border-border bg-card px-3 py-1.5 text-xs text-muted-foreground">
            <span id="preview-coord" className="font-mono text-[11px]">
              Column {(currentSlide?.horizontalIndex ?? 0) + 1} &middot; Row{' '}
              {(currentSlide?.verticalIndex ?? 0) + 1} ({currentSlide?.horizontalIndex ?? 0},{' '}
              {currentSlide?.verticalIndex ?? 0})
            </span>
            <div className="flex items-center gap-1">
              <Button
                type="button"
                id="btn-prev-left"
                variant="outline"
                size="xs"
                aria-label="Preview left"
                onClick={() => stepPreview('left')}
              >
                <ArrowLeft className="h-3 w-3" aria-hidden="true" />
              </Button>
              <Button
                type="button"
                id="btn-prev-up"
                variant="outline"
                size="xs"
                aria-label="Preview up"
                onClick={() => stepPreview('up')}
              >
                <ArrowUp className="h-3 w-3" aria-hidden="true" />
              </Button>
              <Button
                type="button"
                id="btn-prev-down"
                variant="outline"
                size="xs"
                aria-label="Preview down"
                onClick={() => stepPreview('down')}
              >
                <ArrowDown className="h-3 w-3" aria-hidden="true" />
              </Button>
              <Button
                type="button"
                id="btn-prev-right"
                variant="outline"
                size="xs"
                aria-label="Preview right"
                onClick={() => stepPreview('right')}
              >
                <ArrowRight className="h-3 w-3" aria-hidden="true" />
              </Button>
            </div>
          </div>
          <div className="flex min-h-96 flex-1 p-3">
            <iframe
              ref={previewFrameRef}
              id="deck-preview-frame"
              title="Live Reveal.js 2D slide preview"
              sandbox="allow-scripts allow-same-origin"
              srcDoc={previewSrcDoc}
              className="h-full w-full rounded-lg border border-zinc-800 bg-black"
            />
          </div>
        </section>

        <aside
          aria-label="Slide Inspector"
          className="flex min-h-0 flex-col border-l border-border bg-card"
        >
          <div className="flex items-center justify-between border-b border-border px-3 py-2">
            <h2 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
              Slide Inspector
            </h2>
            <span id="inspector-coord" className="font-mono text-[11px] text-muted-foreground">
              ({currentSlide?.horizontalIndex ?? 0}, {currentSlide?.verticalIndex ?? 0})
            </span>
          </div>

          <div className="grid flex-1 content-start gap-2.5 overflow-y-auto p-3">
            <div className="grid grid-cols-2 gap-2">
              <div className="grid gap-1">
                <Label htmlFor="slide-title">Slide Title</Label>
                <Input
                  id="slide-title"
                  value={currentSlide?.title ?? ''}
                  onChange={(e) => updateCurrentSlide((s) => ({ ...s, title: e.target.value }))}
                />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="slide-id">Slide ID</Label>
                <Input
                  id="slide-id"
                  value={currentSlide?.id ?? ''}
                  onChange={(e) => updateCurrentSlide((s) => ({ ...s, id: e.target.value }))}
                  className="font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="grid gap-1">
                <Label htmlFor="slide-format">Authoring Format</Label>
                <Select
                  id="slide-format"
                  value={currentSlide?.format ?? 'markdown'}
                  onChange={(e) =>
                    updateCurrentSlide((s) => ({
                      ...s,
                      format: e.target.value as 'markdown' | 'html',
                    }))
                  }
                >
                  <option value="markdown">Markdown</option>
                  <option value="html">HTML</option>
                </Select>
              </div>
              <div className="grid gap-1">
                <Label htmlFor="slide-transition">Slide Transition</Label>
                <Select
                  id="slide-transition"
                  value={currentSlide?.transition ?? ''}
                  onChange={(e) =>
                    updateCurrentSlide((s) => ({
                      ...s,
                      transition: (e.target.value as RevealTransition) || undefined,
                    }))
                  }
                >
                  <option value="">Deck Default</option>
                  {transitions.map((tr) => (
                    <option key={tr} value={tr}>
                      {capitalize(tr)}
                    </option>
                  ))}
                </Select>
              </div>
            </div>

            <div className="grid gap-1">
              <Label htmlFor="slide-content">Slide Content</Label>
              <div className="flex flex-wrap gap-1 pb-0.5">
                {(['heading', 'bullets', 'code', 'fragment', 'cols'] as const).map((kind) => (
                  <Button
                    key={kind}
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => handleSnippetButton(kind)}
                  >
                    {kind === 'cols' ? '2-Col' : capitalize(kind)}
                  </Button>
                ))}
                <Button
                  type="button"
                  id="btn-upload-img"
                  variant="outline"
                  size="xs"
                  onClick={() => imgInputRef.current?.click()}
                >
                  <ImagePlus className="h-3 w-3" aria-hidden="true" />
                  Image
                </Button>
                <input
                  ref={imgInputRef}
                  id="slide-img-input"
                  type="file"
                  accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml"
                  hidden
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handleImageUpload(file);
                    e.currentTarget.value = '';
                  }}
                />
              </div>
              <Textarea
                ref={contentAreaRef}
                id="slide-content"
                rows={9}
                value={currentSlide?.content ?? ''}
                onChange={(e) => updateCurrentSlide((s) => ({ ...s, content: e.target.value }))}
                onKeyDown={handleContentKeyDown}
                className="font-mono text-xs leading-relaxed"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="grid gap-1">
                <Label htmlFor="slide-bg-color">Background Color</Label>
                <Input
                  id="slide-bg-color"
                  value={currentSlide?.backgroundColor ?? ''}
                  onChange={(e) =>
                    updateCurrentSlide((s) => ({ ...s, backgroundColor: e.target.value }))
                  }
                  placeholder="#0f172a"
                />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="slide-bg-image">Background Image</Label>
                <Input
                  id="slide-bg-image"
                  list="uploaded-images-list"
                  value={currentSlide?.backgroundImage ?? ''}
                  onChange={(e) =>
                    updateCurrentSlide((s) => ({ ...s, backgroundImage: e.target.value }))
                  }
                  placeholder="images/hero.png"
                />
                <datalist id="uploaded-images-list">
                  {uploadedImages.map((img) => (
                    <option key={img.relativePath} value={img.relativePath} />
                  ))}
                </datalist>
              </div>
            </div>

            <div className="grid gap-1">
              <Label htmlFor="slide-interaction">Audience interaction</Label>
              <Select
                id="slide-interaction"
                aria-describedby="slide-interaction-help"
                value={interactionChoice}
                onChange={(e) => applyInteraction(e.target.value as InteractionChoice)}
              >
                <option value="">None</option>
                <option value="poll">Poll · one answer</option>
                <option value="multiple">Poll · multiple answers</option>
                <option value="binary">Poll · two answers</option>
                <option value="rating">Poll · rating scale</option>
                <option value="word-cloud">Word cloud</option>
                <option value="qa">Q&amp;A</option>
              </Select>
              <small id="slide-interaction-help" className="text-[11px] text-muted-foreground">
                Starts when you reach this slide in a live session.
              </small>
            </div>

            {['poll', 'multiple', 'binary', 'rating', 'word-cloud'].includes(interactionChoice) ? (
              <div id="interaction-prompt-field" className="grid gap-1">
                <Label htmlFor="interaction-prompt">Question or prompt</Label>
                <Input
                  id="interaction-prompt"
                  maxLength={280}
                  value={promptDraft}
                  onChange={(e) => applyInteraction(interactionChoice, { prompt: e.target.value })}
                />
              </div>
            ) : null}

            {['poll', 'multiple', 'binary'].includes(interactionChoice) ? (
              <div id="interaction-options-field" className="grid gap-1">
                <Label htmlFor="interaction-options">Answer options</Label>
                <Textarea
                  id="interaction-options"
                  rows={3}
                  aria-describedby="interaction-options-help"
                  value={optionsDraft}
                  onChange={(e) =>
                    applyInteraction(interactionChoice, { optionsText: e.target.value })
                  }
                />
                <small id="interaction-options-help" className="text-[11px] text-muted-foreground">
                  {interactionChoice === 'binary'
                    ? 'Enter two options, one per line.'
                    : 'Enter 2–10 options, one per line.'}
                </small>
              </div>
            ) : null}

            {interactionChoice === 'rating' ? (
              <div id="interaction-rating-field" className="grid gap-2">
                <div className="grid grid-cols-2 gap-2">
                  <div className="grid gap-1">
                    <Label htmlFor="interaction-min">Lowest score</Label>
                    <Input
                      id="interaction-min"
                      type="number"
                      min={0}
                      step={1}
                      value={ratingScale?.min ?? 1}
                      onChange={(e) =>
                        applyInteraction('rating', { min: Number(e.target.value) || 0 })
                      }
                    />
                  </div>
                  <div className="grid gap-1">
                    <Label htmlFor="interaction-max">Highest score</Label>
                    <Input
                      id="interaction-max"
                      type="number"
                      min={1}
                      step={1}
                      value={ratingScale?.max ?? 5}
                      onChange={(e) =>
                        applyInteraction('rating', { max: Number(e.target.value) || 5 })
                      }
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="grid gap-1">
                    <Label htmlFor="interaction-min-label">Low label</Label>
                    <Input
                      id="interaction-min-label"
                      maxLength={100}
                      value={ratingScale?.minLabel ?? ''}
                      onChange={(e) => applyInteraction('rating', { minLabel: e.target.value })}
                    />
                  </div>
                  <div className="grid gap-1">
                    <Label htmlFor="interaction-max-label">High label</Label>
                    <Input
                      id="interaction-max-label"
                      maxLength={100}
                      value={ratingScale?.maxLabel ?? ''}
                      onChange={(e) => applyInteraction('rating', { maxLabel: e.target.value })}
                    />
                  </div>
                </div>
              </div>
            ) : null}

            <div className="grid gap-1">
              <Label htmlFor="slide-notes">Speaker Notes</Label>
              <Textarea
                id="slide-notes"
                rows={3}
                value={currentSlide?.notes ?? ''}
                onChange={(e) => updateCurrentSlide((s) => ({ ...s, notes: e.target.value }))}
                placeholder="Private notes shown in Reveal speaker view (press S)..."
              />
            </div>

            <details className="rounded-md border border-border bg-secondary/25 px-2.5 py-2">
              <summary className="cursor-pointer text-xs font-medium text-muted-foreground">
                Deck Custom CSS
              </summary>
              <div className="mt-2">
                <Textarea
                  id="deck-custom-css"
                  rows={4}
                  value={doc.customCss ?? ''}
                  onChange={(e) => setDoc((prev) => ({ ...prev, customCss: e.target.value }))}
                  placeholder=".reveal h1 { letter-spacing: -0.02em; }"
                  className="font-mono text-xs"
                />
              </div>
            </details>
          </div>
        </aside>
      </main>
    </div>
  );
}
