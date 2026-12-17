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
import { buildRevealPreviewHtml, compactSlideCoordinates } from '../lib/deck-preview';
import { cn, normalizeAdminToken, stripTrailingSlashes } from '../lib/utils';
import '../styles/app-screens.css';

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
    <div className="wf-app grid h-dvh grid-rows-[auto_1fr] overflow-hidden max-lg:h-auto max-lg:overflow-auto">
      <header className="wf-app-header flex flex-wrap items-center gap-2 px-3 py-2">
        <a href="/admin" className="wf-app-btn wf-app-btn--compact">
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Admin</span>
        </a>
        <input
          id="deck-title"
          aria-label="Presentation title"
          value={doc.title}
          onChange={(e) => setDoc((prev) => ({ ...prev, title: e.target.value }))}
          className="wf-app-input wf-app-input--compact min-w-44 max-w-xs flex-1 font-extrabold"
        />

        <div className="flex items-center gap-1.5">
          <label htmlFor="deck-theme" className="text-xs text-muted-foreground">
            Theme
          </label>
          <select
            id="deck-theme"
            aria-label="Reveal.js theme"
            value={doc.theme}
            onChange={(e) => setDoc((prev) => ({ ...prev, theme: e.target.value as RevealTheme }))}
            className="wf-app-select wf-app-select--compact w-28"
          >
            {themes.map((t) => (
              <option key={t} value={t}>
                {capitalize(t)}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-1.5">
          <label htmlFor="deck-transition" className="text-xs text-muted-foreground">
            Transition
          </label>
          <select
            id="deck-transition"
            aria-label="Slide transition"
            value={doc.transition}
            onChange={(e) =>
              setDoc((prev) => ({ ...prev, transition: e.target.value as RevealTransition }))
            }
            className="wf-app-select wf-app-select--compact w-28"
          >
            {transitions.map((tr) => (
              <option key={tr} value={tr}>
                {capitalize(tr)}
              </option>
            ))}
          </select>
        </div>

        {accessEmail ? (
          <span className="wf-app-chip" title="Authenticated via Cloudflare Access">
            {accessEmail}
          </span>
        ) : (
          <div className="flex items-center gap-1.5">
            <input
              id="editor-admin-token"
              type="password"
              aria-label="Admin token"
              value={adminToken}
              onChange={(e) => setAdminToken(e.target.value)}
              placeholder="Admin token"
              className="wf-app-input wf-app-input--compact w-32"
            />
            <button
              type="button"
              id="btn-apply-token"
              onClick={() => void loadEditorState()}
              className="wf-app-btn wf-app-btn--compact"
            >
              Load
            </button>
          </div>
        )}

        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <span
            id="save-status"
            aria-live="polite"
            className={cn(
              'text-xs font-medium',
              saveStatus.kind === 'error'
                ? 'text-[var(--color-error)]'
                : saveStatus.kind === 'ok'
                  ? 'text-[var(--color-success)]'
                  : 'text-muted-foreground',
            )}
          >
            {saveStatus.text}
          </span>
          <ThemeToggle />
          <button
            type="button"
            id="btn-save-deck"
            disabled={!deckLoaded}
            onClick={() => void saveDeck()}
            className="wf-app-btn wf-app-btn--compact wf-app-btn--primary"
          >
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Save Deck</span>
          </button>
          <a
            id="link-view-deck"
            href={viewDeckHref}
            target="_blank"
            rel="noopener noreferrer"
            className="wf-app-btn wf-app-btn--compact"
          >
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Present Deck</span>
          </a>
          <button
            type="button"
            id="btn-launch-session"
            disabled={!deckLoaded}
            onClick={() => void handleLaunchSession()}
            className="wf-app-btn wf-app-btn--compact wf-app-btn--success"
          >
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Start Live Session</span>
          </button>
        </div>
      </header>

      <main className="grid min-h-0 grid-cols-[290px_minmax(0,1fr)_340px] max-lg:grid-cols-1">
        <section
          aria-label="2D Slide Matrix"
          className="flex min-h-0 flex-col border-r-2 border-[var(--color-ink)] bg-[var(--color-paper)]"
        >
          <div className="flex flex-col gap-2 border-b-2 border-[var(--color-ink)] p-2.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-extrabold">2D Slide Grid (4-Direction)</h2>
              <span id="slide-count-label" className="wf-app-chip num">
                {doc.slides.length} {doc.slides.length === 1 ? 'slide' : 'slides'}
              </span>
            </div>
            <div className="flex flex-wrap gap-1">
              <button
                type="button"
                id="btn-add-h"
                onClick={handleAddHorizontal}
                title="Add horizontal slide column"
                className="wf-app-btn wf-app-btn--compact"
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
                <span>Slide</span>
                <ArrowRight className="h-3 w-3" aria-hidden="true" />
              </button>
              <button
                type="button"
                id="btn-add-v"
                onClick={handleAddVertical}
                title="Add vertical sub-slide below current"
                className="wf-app-btn wf-app-btn--compact"
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
                <span>Sub-slide</span>
                <ArrowDown className="h-3 w-3" aria-hidden="true" />
              </button>
              <button
                type="button"
                id="btn-dup-slide"
                onClick={handleDuplicateSlide}
                title="Duplicate selected slide"
                aria-label="Duplicate selected slide"
                className="wf-app-btn wf-app-btn--compact px-2"
              >
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                id="btn-del-slide"
                onClick={handleDeleteSlide}
                title="Delete selected slide"
                aria-label="Delete selected slide"
                className="wf-app-btn wf-app-btn--compact wf-app-btn--danger px-2"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
            <div aria-label="Move selected slide" className="flex items-center gap-1">
              <span className="mr-1 text-xs text-muted-foreground">Move:</span>
              <button
                type="button"
                id="btn-move-left"
                onClick={() => handleMoveSelected(-1, 0)}
                title="Move slide left"
                aria-label="Move slide left"
                className="wf-app-btn wf-app-btn--compact px-2"
              >
                <ArrowLeft className="h-3 w-3" aria-hidden="true" />
              </button>
              <button
                type="button"
                id="btn-move-up"
                onClick={() => handleMoveSelected(0, -1)}
                title="Move slide up in stack"
                aria-label="Move slide up in stack"
                className="wf-app-btn wf-app-btn--compact px-2"
              >
                <ArrowUp className="h-3 w-3" aria-hidden="true" />
              </button>
              <button
                type="button"
                id="btn-move-down"
                onClick={() => handleMoveSelected(0, 1)}
                title="Move slide down in stack"
                aria-label="Move slide down in stack"
                className="wf-app-btn wf-app-btn--compact px-2"
              >
                <ArrowDown className="h-3 w-3" aria-hidden="true" />
              </button>
              <button
                type="button"
                id="btn-move-right"
                onClick={() => handleMoveSelected(1, 0)}
                title="Move slide right"
                aria-label="Move slide right"
                className="wf-app-btn wf-app-btn--compact px-2"
              >
                <ArrowRight className="h-3 w-3" aria-hidden="true" />
              </button>
            </div>
          </div>

          <section
            id="grid-container"
            aria-label="2D slide layout"
            className="flex flex-1 items-start gap-2.5 overflow-auto p-2.5"
          >
            {columns.map(([colH, items]) => (
              <div
                key={colH}
                className="flex w-32 shrink-0 flex-col gap-1.5 border-r border-[var(--color-rule)] pr-2 last:border-r-0 last:pr-0"
              >
                <div className="flex items-center justify-between px-0.5 text-xs font-extrabold text-muted-foreground num">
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
                      aria-pressed={active}
                      onClick={() => handleSelectSlide(index)}
                      className={cn(
                        'grid w-full cursor-pointer gap-1 border-2 p-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-[var(--color-focus)] active:translate-y-px',
                        active
                          ? 'border-[var(--color-accent)] bg-[var(--color-accent)] text-[var(--color-accent-ink)]'
                          : 'border-[var(--color-ink)] bg-[var(--color-paper-3)] text-[var(--color-ink)] hover:bg-[var(--color-paper-2)]',
                      )}
                    >
                      <span
                        className={cn(
                          'text-xs font-extrabold num',
                          active ? 'text-[var(--color-accent-2)]' : 'text-[var(--color-accent)]',
                        )}
                      >
                        ({slide.horizontalIndex}, {slide.verticalIndex})
                      </span>
                      <span className="truncate text-xs font-extrabold">
                        {slide.title || 'Untitled'}
                      </span>
                      <span className="flex flex-wrap gap-1 text-xs opacity-85">
                        <span>{slide.format}</span>
                        {interactionLabel ? <span>({interactionLabel})</span> : null}
                      </span>
                    </button>
                  );
                })}
              </div>
            ))}
          </section>
        </section>

        <section
          aria-label="Live Reveal.js Preview"
          className="flex min-h-0 flex-col bg-[var(--color-plate)]"
        >
          <div className="flex items-center justify-between gap-2 border-b-2 border-[var(--color-ink)] bg-[var(--color-paper)] px-3 py-1.5 text-xs text-muted-foreground">
            <span id="preview-coord" className="num font-medium">
              Column {(currentSlide?.horizontalIndex ?? 0) + 1}, Row{' '}
              {(currentSlide?.verticalIndex ?? 0) + 1} ({currentSlide?.horizontalIndex ?? 0},{' '}
              {currentSlide?.verticalIndex ?? 0})
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                id="btn-prev-left"
                aria-label="Preview left"
                onClick={() => stepPreview('left')}
                className="wf-app-btn wf-app-btn--compact px-2"
              >
                <ArrowLeft className="h-3 w-3" aria-hidden="true" />
              </button>
              <button
                type="button"
                id="btn-prev-up"
                aria-label="Preview up"
                onClick={() => stepPreview('up')}
                className="wf-app-btn wf-app-btn--compact px-2"
              >
                <ArrowUp className="h-3 w-3" aria-hidden="true" />
              </button>
              <button
                type="button"
                id="btn-prev-down"
                aria-label="Preview down"
                onClick={() => stepPreview('down')}
                className="wf-app-btn wf-app-btn--compact px-2"
              >
                <ArrowDown className="h-3 w-3" aria-hidden="true" />
              </button>
              <button
                type="button"
                id="btn-prev-right"
                aria-label="Preview right"
                onClick={() => stepPreview('right')}
                className="wf-app-btn wf-app-btn--compact px-2"
              >
                <ArrowRight className="h-3 w-3" aria-hidden="true" />
              </button>
            </div>
          </div>
          <div className="flex min-h-96 flex-1 p-3">
            <iframe
              ref={previewFrameRef}
              id="deck-preview-frame"
              title="Live Reveal.js 2D slide preview"
              sandbox="allow-scripts allow-same-origin"
              srcDoc={previewSrcDoc}
              className="h-full w-full border-2 border-[var(--color-plate-rule)] bg-black"
            />
          </div>
        </section>

        <aside
          aria-label="Slide Inspector"
          className="flex min-h-0 flex-col border-l-2 border-[var(--color-ink)] bg-[var(--color-paper)]"
        >
          <div className="flex items-center justify-between border-b-2 border-[var(--color-ink)] px-3 py-2">
            <h2 className="text-xs font-extrabold">Slide Inspector</h2>
            <span id="inspector-coord" className="text-xs text-muted-foreground num">
              ({currentSlide?.horizontalIndex ?? 0}, {currentSlide?.verticalIndex ?? 0})
            </span>
          </div>

          <div className="grid flex-1 content-start gap-3 overflow-y-auto p-3">
            <div className="grid grid-cols-2 gap-2">
              <div className="grid gap-1">
                <label htmlFor="slide-title" className="text-xs font-medium">
                  Slide Title
                </label>
                <input
                  id="slide-title"
                  value={currentSlide?.title ?? ''}
                  onChange={(e) => updateCurrentSlide((s) => ({ ...s, title: e.target.value }))}
                  className="wf-app-input wf-app-input--compact"
                />
              </div>
              <div className="grid gap-1">
                <label htmlFor="slide-id" className="text-xs font-medium">
                  Slide ID
                </label>
                <input
                  id="slide-id"
                  value={currentSlide?.id ?? ''}
                  onChange={(e) => updateCurrentSlide((s) => ({ ...s, id: e.target.value }))}
                  className="wf-app-input wf-app-input--compact"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="grid gap-1">
                <label htmlFor="slide-format" className="text-xs font-medium">
                  Authoring Format
                </label>
                <select
                  id="slide-format"
                  value={currentSlide?.format ?? 'markdown'}
                  onChange={(e) =>
                    updateCurrentSlide((s) => ({
                      ...s,
                      format: e.target.value as 'markdown' | 'html',
                    }))
                  }
                  className="wf-app-select wf-app-select--compact"
                >
                  <option value="markdown">Markdown</option>
                  <option value="html">HTML</option>
                </select>
              </div>
              <div className="grid gap-1">
                <label htmlFor="slide-transition" className="text-xs font-medium">
                  Slide Transition
                </label>
                <select
                  id="slide-transition"
                  value={currentSlide?.transition ?? ''}
                  onChange={(e) =>
                    updateCurrentSlide((s) => ({
                      ...s,
                      transition: (e.target.value as RevealTransition) || undefined,
                    }))
                  }
                  className="wf-app-select wf-app-select--compact"
                >
                  <option value="">Deck Default</option>
                  {transitions.map((tr) => (
                    <option key={tr} value={tr}>
                      {capitalize(tr)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid gap-1.5">
              <label htmlFor="slide-content" className="text-xs font-medium">
                Slide Content
              </label>
              <div className="flex flex-wrap gap-1">
                {(['heading', 'bullets', 'code', 'fragment', 'cols'] as const).map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => handleSnippetButton(kind)}
                    className="wf-app-btn wf-app-btn--compact"
                  >
                    {kind === 'cols' ? '2-Col' : capitalize(kind)}
                  </button>
                ))}
                <button
                  type="button"
                  id="btn-upload-img"
                  onClick={() => imgInputRef.current?.click()}
                  className="wf-app-btn wf-app-btn--compact"
                >
                  <ImagePlus className="h-3 w-3" aria-hidden="true" />
                  <span>Image</span>
                </button>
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
              <textarea
                ref={contentAreaRef}
                id="slide-content"
                rows={9}
                value={currentSlide?.content ?? ''}
                onChange={(e) => updateCurrentSlide((s) => ({ ...s, content: e.target.value }))}
                onKeyDown={handleContentKeyDown}
                className="wf-app-textarea text-xs leading-relaxed"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="grid gap-1">
                <label htmlFor="slide-bg-color" className="text-xs font-medium">
                  Background Color
                </label>
                <input
                  id="slide-bg-color"
                  value={currentSlide?.backgroundColor ?? ''}
                  onChange={(e) =>
                    updateCurrentSlide((s) => ({ ...s, backgroundColor: e.target.value }))
                  }
                  placeholder="#0f172a"
                  className="wf-app-input wf-app-input--compact"
                />
              </div>
              <div className="grid gap-1">
                <label htmlFor="slide-bg-image" className="text-xs font-medium">
                  Background Image
                </label>
                <input
                  id="slide-bg-image"
                  list="uploaded-images-list"
                  value={currentSlide?.backgroundImage ?? ''}
                  onChange={(e) =>
                    updateCurrentSlide((s) => ({ ...s, backgroundImage: e.target.value }))
                  }
                  placeholder="images/hero.png"
                  className="wf-app-input wf-app-input--compact"
                />
                <datalist id="uploaded-images-list">
                  {uploadedImages.map((img) => (
                    <option key={img.relativePath} value={img.relativePath} />
                  ))}
                </datalist>
              </div>
            </div>

            <div className="grid gap-1">
              <label htmlFor="slide-interaction" className="text-xs font-medium">
                Audience interaction
              </label>
              <select
                id="slide-interaction"
                aria-describedby="slide-interaction-help"
                value={interactionChoice}
                onChange={(e) => applyInteraction(e.target.value as InteractionChoice)}
                className="wf-app-select wf-app-select--compact"
              >
                <option value="">None</option>
                <option value="poll">Poll: one answer</option>
                <option value="multiple">Poll: multiple answers</option>
                <option value="binary">Poll: two answers</option>
                <option value="rating">Poll: rating scale</option>
                <option value="word-cloud">Word cloud</option>
                <option value="qa">Q&amp;A</option>
              </select>
              <small id="slide-interaction-help" className="text-xs text-muted-foreground">
                Starts when you reach this slide in a live session.
              </small>
            </div>

            {['poll', 'multiple', 'binary', 'rating', 'word-cloud'].includes(interactionChoice) ? (
              <div id="interaction-prompt-field" className="grid gap-1">
                <label htmlFor="interaction-prompt" className="text-xs font-medium">
                  Question or prompt
                </label>
                <input
                  id="interaction-prompt"
                  maxLength={280}
                  value={promptDraft}
                  onChange={(e) => applyInteraction(interactionChoice, { prompt: e.target.value })}
                  className="wf-app-input wf-app-input--compact"
                />
              </div>
            ) : null}

            {['poll', 'multiple', 'binary'].includes(interactionChoice) ? (
              <div id="interaction-options-field" className="grid gap-1">
                <label htmlFor="interaction-options" className="text-xs font-medium">
                  Answer options
                </label>
                <textarea
                  id="interaction-options"
                  rows={3}
                  aria-describedby="interaction-options-help"
                  value={optionsDraft}
                  onChange={(e) =>
                    applyInteraction(interactionChoice, { optionsText: e.target.value })
                  }
                  className="wf-app-textarea text-xs"
                />
                <small id="interaction-options-help" className="text-xs text-muted-foreground">
                  {interactionChoice === 'binary'
                    ? 'Enter two options, one per line.'
                    : 'Enter 2 to 10 options, one per line.'}
                </small>
              </div>
            ) : null}

            {interactionChoice === 'rating' ? (
              <div id="interaction-rating-field" className="grid gap-2">
                <div className="grid grid-cols-2 gap-2">
                  <div className="grid gap-1">
                    <label htmlFor="interaction-min" className="text-xs font-medium">
                      Lowest score
                    </label>
                    <input
                      id="interaction-min"
                      type="number"
                      min={0}
                      step={1}
                      value={ratingScale?.min ?? 1}
                      onChange={(e) =>
                        applyInteraction('rating', { min: Number(e.target.value) || 0 })
                      }
                      className="wf-app-input wf-app-input--compact"
                    />
                  </div>
                  <div className="grid gap-1">
                    <label htmlFor="interaction-max" className="text-xs font-medium">
                      Highest score
                    </label>
                    <input
                      id="interaction-max"
                      type="number"
                      min={1}
                      step={1}
                      value={ratingScale?.max ?? 5}
                      onChange={(e) =>
                        applyInteraction('rating', { max: Number(e.target.value) || 5 })
                      }
                      className="wf-app-input wf-app-input--compact"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="grid gap-1">
                    <label htmlFor="interaction-min-label" className="text-xs font-medium">
                      Low label
                    </label>
                    <input
                      id="interaction-min-label"
                      maxLength={100}
                      value={ratingScale?.minLabel ?? ''}
                      onChange={(e) => applyInteraction('rating', { minLabel: e.target.value })}
                      className="wf-app-input wf-app-input--compact"
                    />
                  </div>
                  <div className="grid gap-1">
                    <label htmlFor="interaction-max-label" className="text-xs font-medium">
                      High label
                    </label>
                    <input
                      id="interaction-max-label"
                      maxLength={100}
                      value={ratingScale?.maxLabel ?? ''}
                      onChange={(e) => applyInteraction('rating', { maxLabel: e.target.value })}
                      className="wf-app-input wf-app-input--compact"
                    />
                  </div>
                </div>
              </div>
            ) : null}

            <div className="grid gap-1">
              <label htmlFor="slide-notes" className="text-xs font-medium">
                Speaker Notes
              </label>
              <textarea
                id="slide-notes"
                rows={3}
                value={currentSlide?.notes ?? ''}
                onChange={(e) => updateCurrentSlide((s) => ({ ...s, notes: e.target.value }))}
                placeholder="Private notes shown in Reveal speaker view (press S)…"
                className="wf-app-textarea text-xs"
              />
            </div>

            <details className="wf-app-subpanel">
              <summary className="cursor-pointer text-xs font-extrabold">Deck Custom CSS</summary>
              <div className="mt-2">
                <textarea
                  id="deck-custom-css"
                  rows={4}
                  value={doc.customCss ?? ''}
                  onChange={(e) => setDoc((prev) => ({ ...prev, customCss: e.target.value }))}
                  placeholder=".reveal h1 { letter-spacing: -0.02em; }"
                  className="wf-app-textarea text-xs"
                />
              </div>
            </details>
          </div>
        </aside>
      </main>
    </div>
  );
}
