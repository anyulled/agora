import type { Presentation, PresentationSession, SlideMetadata } from '@agora/contracts';
import {
  ArrowLeft,
  Copy,
  ExternalLink,
  FileArchive,
  FolderGit2,
  KeyRound,
  LayoutGrid,
  Play,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import type { AdminBootstrap } from '../bootstrap';
import { ThemeToggle } from '../components/theme/theme-toggle';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../components/ui/dialog';
import { cn, normalizeAdminToken, stripTrailingSlashes } from '../lib/utils';
import '../styles/app-screens.css';

interface ApiError extends Error {
  status?: number;
}

export function AdminPage({
  localDevToken,
  accessEmail,
  accessLogoutUrl,
  publicOrigin: rawPublicOrigin,
}: Omit<AdminBootstrap, 'page'>) {
  const publicOrigin = stripTrailingSlashes(rawPublicOrigin);
  const portalHref = publicOrigin ? `${publicOrigin}/` : '/';

  const [tokenValue, setTokenValue] = useState<string>(() => localDevToken || '');
  const [statusBanner, setStatusBanner] = useState<{ text: string; error?: boolean } | null>(null);
  const [presentations, setPresentations] = useState<Presentation[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [listError, setListError] = useState('');

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploading, setUploading] = useState(false);

  const [githubUrl, setGithubUrl] = useState('');
  const [githubBranch, setGithubBranch] = useState('');
  const [githubFolder, setGithubFolder] = useState('');
  const [githubTitle, setGithubTitle] = useState('');
  const [syncingGithub, setSyncingGithub] = useState(false);

  const [slugDrafts, setSlugDrafts] = useState<Record<string, string>>({});
  const [slugStatuses, setSlugStatuses] = useState<Record<string, string>>({});
  const [busyCardId, setBusyCardId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Presentation | null>(null);

  const statusRef = useRef<HTMLDivElement>(null);
  const tokenInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const tokenRef = useRef(tokenValue);
  tokenRef.current = tokenValue;

  const showStatus = useCallback((text: string, error = false) => {
    setStatusBanner({ text, error });
    if (error && typeof statusRef.current?.scrollIntoView === 'function') {
      statusRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, []);

  useEffect(() => {
    if (!statusBanner || statusBanner.error) return;
    const timer = setTimeout(() => setStatusBanner(null), 4000);
    return () => clearTimeout(timer);
  }, [statusBanner]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const queryToken = normalizeAdminToken(
      new URLSearchParams(window.location.search).get('token'),
    );
    const active = queryToken || localDevToken || '';
    if (active) {
      setTokenValue(active);
    }
  }, [localDevToken]);

  const adminApi = useCallback(
    async <T,>(path: string, options: RequestInit = {}): Promise<T> => {
      const headers = new Headers(options.headers);
      if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      const activeToken = normalizeAdminToken(tokenRef.current);
      if (!accessEmail && activeToken) {
        headers.set('x-admin-token', activeToken);
      }
      const res = await fetch(`/api/v1${path}`, { ...options, headers });
      const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
      if (!res.ok) {
        const err: ApiError = new Error(data.error || `Request failed (${res.status})`);
        err.status = res.status;
        throw err;
      }
      return data;
    },
    [accessEmail],
  );

  const loadPresentations = useCallback(async () => {
    setLoadingList(true);
    setListError('');
    try {
      const list = await adminApi<Presentation[]>('/presentations');
      setPresentations(list ?? []);
      setSlugDrafts(Object.fromEntries((list ?? []).map((item) => [item.id, item.slug ?? ''])));
    } catch (err) {
      setListError(err instanceof Error ? err.message : 'Failed to load presentations');
    } finally {
      setLoadingList(false);
    }
  }, [adminApi]);

  useEffect(() => {
    void loadPresentations();
  }, [loadPresentations]);

  const handleApplyToken = () => {
    const normalized = normalizeAdminToken(tokenValue);
    setTokenValue(normalized);
    showStatus(normalized ? 'Admin token applied to session.' : 'Token cleared.');
    void loadPresentations();
  };

  const handleUploadDeck = async () => {
    if (!selectedFile) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', selectedFile);
      if (uploadTitle.trim()) fd.append('title', uploadTitle.trim());
      const res = await adminApi<{ slides?: SlideMetadata[] }>('/presentations/upload', {
        method: 'POST',
        body: fd,
      });
      showStatus(`Deck uploaded! Parsed ${res.slides?.length ?? 0} slide(s).`);
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      setUploadTitle('');
      await loadPresentations();
    } catch (err) {
      showStatus(
        `Error uploading deck: ${err instanceof Error ? err.message : 'Upload failed'}`,
        true,
      );
    } finally {
      setUploading(false);
    }
  };

  const handleGithubImport = async () => {
    const repoUrl = githubUrl.trim();
    if (!repoUrl) {
      showStatus('Please enter a GitHub repository URL.', true);
      return;
    }
    setSyncingGithub(true);
    try {
      const res = await adminApi<{ slides?: SlideMetadata[] }>('/presentations/github-sync', {
        method: 'POST',
        body: JSON.stringify({
          repoUrl,
          branch: githubBranch.trim() || undefined,
          rootFolder: githubFolder.trim() || undefined,
          presentationTitle: githubTitle.trim() || undefined,
        }),
      });
      showStatus(`Imported from GitHub! Parsed ${res.slides?.length ?? 0} slide(s).`);
      setGithubUrl('');
      setGithubBranch('');
      setGithubFolder('');
      setGithubTitle('');
      await loadPresentations();
    } catch (err) {
      showStatus(
        `GitHub sync failed: ${err instanceof Error ? err.message : 'Import failed'}`,
        true,
      );
    } finally {
      setSyncingGithub(false);
    }
  };

  const handleSaveSlug = async (event: FormEvent<HTMLFormElement>, presId: string) => {
    event.preventDefault();
    const draft = (slugDrafts[presId] ?? '').trim();
    setSlugStatuses((prev) => ({ ...prev, [presId]: 'Saving…' }));
    try {
      const updated = await adminApi<Presentation>(
        `/presentations/${encodeURIComponent(presId)}/slug`,
        {
          method: 'PATCH',
          body: JSON.stringify({ slug: draft || null }),
        },
      );
      setPresentations((prev) =>
        prev.map((p) => (p.id === presId ? { ...p, slug: updated.slug } : p)),
      );
      setSlugStatuses((prev) => ({
        ...prev,
        [presId]: updated.slug ? 'Slug saved.' : 'Slug cleared.',
      }));
    } catch (err) {
      setSlugStatuses((prev) => ({
        ...prev,
        [presId]: err instanceof Error ? err.message : 'Save failed',
      }));
    }
  };

  const handleStartLiveSession = async (presId: string) => {
    setBusyCardId(presId);
    try {
      const session = await adminApi<PresentationSession & { presenterToken: string }>(
        `/presentations/${encodeURIComponent(presId)}/sessions`,
        {
          method: 'POST',
          body: JSON.stringify({ status: 'live' }),
        },
      );
      window.location.assign(
        `${publicOrigin}/projector/${encodeURIComponent(session.id)}?token=${encodeURIComponent(session.presenterToken)}`,
      );
    } catch (err) {
      const apiErr = err as ApiError;
      if (
        apiErr.status === 401 ||
        apiErr.status === 403 ||
        /unauthorized/i.test(apiErr.message || '')
      ) {
        showStatus(
          'Admin token required to start a live session. Enter your Admin Bearer Token above and try again.',
          true,
        );
        tokenInputRef.current?.focus();
      } else {
        showStatus(`Error starting session: ${apiErr.message}`, true);
      }
    } finally {
      setBusyCardId(null);
    }
  };

  const handleResyncGithub = async (pres: Presentation) => {
    if (!pres.githubRepoUrl) return;
    setBusyCardId(pres.id);
    try {
      const res = await adminApi<{ presentation?: Presentation }>('/presentations/github-sync', {
        method: 'POST',
        body: JSON.stringify({
          presentationId: pres.id,
          repoUrl: pres.githubRepoUrl,
          branch: pres.githubBranch || undefined,
        }),
      });
      showStatus(
        `Presentation synced with GitHub! Revision: ${res.presentation?.revision ?? 'updated'}`,
      );
      await loadPresentations();
    } catch (err) {
      showStatus(`GitHub sync failed: ${err instanceof Error ? err.message : 'Sync error'}`, true);
    } finally {
      setBusyCardId(null);
    }
  };

  const handleDuplicate = async (presId: string) => {
    setBusyCardId(presId);
    try {
      await adminApi(`/presentations/${encodeURIComponent(presId)}/duplicate`, {
        method: 'POST',
      });
      showStatus('Presentation duplicated with a fresh revision.');
      await loadPresentations();
    } catch (err) {
      showStatus(
        `Duplicate failed: ${err instanceof Error ? err.message : 'Could not duplicate'}`,
        true,
      );
    } finally {
      setBusyCardId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setDeleteTarget(null);
    setBusyCardId(target.id);
    try {
      await adminApi(`/presentations/${encodeURIComponent(target.id)}`, {
        method: 'DELETE',
        headers: { 'x-confirm-destroy': 'true' },
      });
      showStatus('Presentation deleted.');
      await loadPresentations();
    } catch (err) {
      showStatus(
        `Error deleting presentation: ${err instanceof Error ? err.message : 'Delete failed'}`,
        true,
      );
    } finally {
      setBusyCardId(null);
    }
  };

  const activeNormalizedToken = normalizeAdminToken(tokenValue);

  return (
    <div className="wf-app min-h-dvh flex flex-col">
      <header className="wf-app-header">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-3 px-4 wf-app-header__inner">
          <div className="wf-app-brand">
            <img
              src="/assets/agora-logo.svg"
              width={98}
              height={28}
              alt="Agora"
              className="h-5 w-auto px-1.5 py-0.5 bg-[var(--color-plate)]"
            />
            <h1 className="wf-app-brand__title">Agora Admin Console</h1>
          </div>
          <div className="flex items-center gap-2">
            <ThemeToggle />
            <a href={portalHref} className="wf-app-btn wf-app-btn--compact">
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Attendee Portal</span>
            </a>
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-4 px-4 py-5">
        <div ref={statusRef} id="status-container" aria-live="polite">
          {statusBanner ? (
            <div className={cn('wf-app-feedback', statusBanner.error && 'wf-app-feedback--error')}>
              {statusBanner.text}
            </div>
          ) : null}
        </div>

        <section aria-labelledby="token-heading" className="wf-app-panel--indigo grid gap-3">
          <div className="flex items-center justify-between gap-2">
            <h2
              id="token-heading"
              className="inline-flex items-center gap-1.5 text-sm font-extrabold"
            >
              {accessEmail ? (
                <ShieldCheck className="h-4 w-4 text-[var(--color-success)]" aria-hidden="true" />
              ) : (
                <KeyRound className="h-4 w-4 text-[var(--color-accent)]" aria-hidden="true" />
              )}
              <span>Admin Authentication</span>
            </h2>
            {accessEmail ? (
              <span className="wf-app-chip wf-app-chip--live">Cloudflare Access</span>
            ) : null}
          </div>
          <p id="token-help-text" className="text-xs text-muted-foreground">
            {accessEmail ? (
              <>
                Signed in via Cloudflare Access as{' '}
                <strong className="font-extrabold text-foreground">{accessEmail}</strong>.
                {accessLogoutUrl ? (
                  <a href={accessLogoutUrl} className="ml-2 font-medium underline">
                    Sign out
                  </a>
                ) : null}
              </>
            ) : localDevToken ? (
              'Local development admin session is active automatically. Enter a custom token below to override.'
            ) : (
              'Admin tokens are kept for this browser tab session (sessionStorage) only.'
            )}
          </p>
          {!accessEmail ? (
            <div id="manual-token-controls" className="flex flex-wrap items-end gap-2">
              <div className="min-w-56 flex-1 grid gap-1">
                <label htmlFor="admin-token" className="text-xs font-medium">
                  Admin Bearer Token
                </label>
                <input
                  ref={tokenInputRef}
                  id="admin-token"
                  type="password"
                  value={tokenValue}
                  onChange={(e) => setTokenValue(e.target.value)}
                  placeholder="Enter admin token…"
                  autoComplete="off"
                  className="wf-app-input"
                />
              </div>
              <button
                id="btn-save-token"
                type="button"
                onClick={handleApplyToken}
                className="wf-app-btn"
              >
                Apply Token
              </button>
            </div>
          ) : null}
        </section>

        <div className="grid gap-4 lg:grid-cols-2">
          <section aria-labelledby="upload-deck-heading" className="wf-app-panel grid gap-3">
            <div className="grid gap-1">
              <h2
                id="upload-deck-heading"
                className="inline-flex items-center gap-1.5 text-sm font-extrabold"
              >
                <FileArchive className="h-4 w-4 text-[var(--color-accent)]" aria-hidden="true" />
                <span>Upload Reveal.js Deck (ZIP or HTML)</span>
              </h2>
              <p className="text-xs text-muted-foreground">
                Upload a Reveal.js archive (.zip) or standalone HTML. Slides, assets, and 2D
                coordinates are extracted automatically.
              </p>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              id="deck-file-input"
              accept=".zip,.html,.htm"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) setSelectedFile(file);
              }}
            />
            <button
              type="button"
              id="dropzone"
              aria-label="Drop presentation files here or click to select"
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                const file = e.dataTransfer.files[0];
                if (file) setSelectedFile(file);
              }}
              className={cn(
                'flex cursor-pointer flex-col items-center justify-center border-2 border-dashed px-4 py-5 text-center transition-colors focus-visible:outline-2 focus-visible:outline-[var(--color-focus)] active:translate-y-px',
                dragOver
                  ? 'border-[var(--color-accent)] bg-[var(--color-paper-2)]'
                  : 'border-[var(--color-rule)] bg-[var(--color-paper)] hover:border-[var(--color-ink)]',
              )}
            >
              <Upload className="mb-1.5 h-4 w-4 text-[var(--color-accent)]" aria-hidden="true" />
              <span className="text-xs font-extrabold">Drop ZIP or HTML deck, or browse</span>
              <span className="mt-1 text-xs text-muted-foreground">
                Accepts .zip archives or raw HTML decks
              </span>
            </button>

            {selectedFile ? (
              <p id="file-info" className="text-xs font-extrabold text-[var(--color-accent)] num">
                Selected: {selectedFile.name} ({Math.round(selectedFile.size / 1024)} KB)
              </p>
            ) : null}

            <div className="flex flex-wrap gap-2">
              <input
                id="upload-deck-title"
                value={uploadTitle}
                onChange={(e) => setUploadTitle(e.target.value)}
                placeholder="Optional title override…"
                className="wf-app-input min-w-44 flex-1"
              />
              <button
                id="btn-upload-deck"
                type="button"
                disabled={!selectedFile || uploading}
                onClick={() => void handleUploadDeck()}
                className="wf-app-btn wf-app-btn--primary"
              >
                {uploading ? 'Uploading…' : 'Upload & Parse Deck'}
              </button>
            </div>
          </section>

          <section aria-labelledby="github-sync-heading" className="wf-app-panel--coral grid gap-3">
            <div className="grid gap-1">
              <h2
                id="github-sync-heading"
                className="inline-flex items-center gap-1.5 text-sm font-extrabold"
              >
                <FolderGit2 className="h-4 w-4 text-[var(--color-accent)]" aria-hidden="true" />
                <span>Import / Sync from GitHub</span>
              </h2>
              <p className="text-xs text-muted-foreground">
                Fetch a GitHub repository archive, extract slides &amp; static assets, and map 2D
                coordinates automatically.
              </p>
            </div>
            <div className="grid gap-1">
              <label htmlFor="github-repo-url" className="text-xs font-medium">
                GitHub Repository URL *
              </label>
              <input
                id="github-repo-url"
                value={githubUrl}
                onChange={(e) => setGithubUrl(e.target.value)}
                placeholder="https://github.com/owner/repo"
                required
                className="wf-app-input"
              />
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <div className="grid gap-1">
                <label htmlFor="github-branch" className="text-xs font-medium">
                  Branch
                </label>
                <input
                  id="github-branch"
                  value={githubBranch}
                  onChange={(e) => setGithubBranch(e.target.value)}
                  placeholder="main"
                  className="wf-app-input"
                />
              </div>
              <div className="grid gap-1">
                <label htmlFor="github-root-folder" className="text-xs font-medium">
                  Subfolder
                </label>
                <input
                  id="github-root-folder"
                  value={githubFolder}
                  onChange={(e) => setGithubFolder(e.target.value)}
                  placeholder="e.g. slides"
                  className="wf-app-input"
                />
              </div>
              <div className="col-span-2 grid gap-1 sm:col-span-1">
                <label htmlFor="github-deck-title" className="text-xs font-medium">
                  Title Override
                </label>
                <input
                  id="github-deck-title"
                  value={githubTitle}
                  onChange={(e) => setGithubTitle(e.target.value)}
                  placeholder="Optional title"
                  className="wf-app-input"
                />
              </div>
            </div>
            <div>
              <button
                id="btn-github-sync"
                type="button"
                disabled={syncingGithub}
                onClick={() => void handleGithubImport()}
                className="wf-app-btn wf-app-btn--primary"
              >
                {syncingGithub ? 'Importing from GitHub…' : 'Import / Sync Deck'}
              </button>
            </div>
          </section>
        </div>

        <section aria-labelledby="presentations-heading" className="wf-app-panel grid gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 id="presentations-heading" className="text-base font-extrabold">
                Presentations
              </h2>
              <p className="text-xs text-muted-foreground">
                Manage revisions, public slugs, 2D Studio authoring, and live rooms.
              </p>
            </div>
            <button
              id="btn-refresh-pres"
              type="button"
              onClick={() => void loadPresentations()}
              className="wf-app-btn wf-app-btn--compact"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Refresh</span>
            </button>
          </div>
          <div id="presentations-list" aria-live="polite" className="grid gap-3">
            {loadingList ? (
              <p className="text-xs text-muted-foreground">Loading presentations…</p>
            ) : listError ? (
              <p className="text-xs text-destructive">Failed to load: {listError}</p>
            ) : presentations.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                No presentations found. Upload a deck or import one from GitHub above.
              </p>
            ) : (
              presentations.map((p) => {
                const slideCount = p.slides?.length ?? 0;
                const isBusy = busyCardId === p.id;
                const editorHref = `/admin/editor/${encodeURIComponent(p.id)}${
                  !accessEmail && activeNormalizedToken
                    ? `?token=${encodeURIComponent(activeNormalizedToken)}`
                    : ''
                }`;
                const deckHref = `${publicOrigin}${
                  p.slug
                    ? `/p/${encodeURIComponent(p.slug)}`
                    : `/deck/${encodeURIComponent(p.id)}/index.html`
                }`;

                return (
                  <article key={p.id} data-id={p.id} className="wf-app-subpanel grid gap-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-sm font-extrabold">{p.title || 'Untitled'}</h3>
                        {p.description ? (
                          <p className="mt-0.5 text-xs text-muted-foreground">{p.description}</p>
                        ) : null}
                        {p.githubRepoUrl ? (
                          <span className="mt-1 inline-flex items-center gap-1 text-xs">
                            <FolderGit2
                              className="h-3.5 w-3.5 text-[var(--color-accent)]"
                              aria-hidden="true"
                            />
                            <a
                              href={p.githubRepoUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="underline"
                            >
                              {p.githubRepoUrl.replace(/^https?:\/\/github\.com\//, '')}
                            </a>
                            <span className="text-muted-foreground">
                              ({p.githubBranch || 'main'})
                            </span>
                          </span>
                        ) : null}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="wf-app-chip num">
                          {slideCount} {slideCount === 1 ? 'slide' : 'slides'}
                        </span>
                        <span className="wf-app-chip num">rev {p.revision || '1'}</span>
                      </div>
                    </div>

                    <form
                      onSubmit={(e) => void handleSaveSlug(e, p.id)}
                      className="flex flex-wrap items-center gap-2"
                    >
                      <label htmlFor={`slug-${p.id}`} className="text-xs text-muted-foreground">
                        Public slug
                      </label>
                      <input
                        id={`slug-${p.id}`}
                        name="slug"
                        value={slugDrafts[p.id] ?? ''}
                        onChange={(e) =>
                          setSlugDrafts((prev) => ({ ...prev, [p.id]: e.target.value }))
                        }
                        maxLength={64}
                        pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
                        placeholder="my-presentation"
                        autoComplete="off"
                        spellCheck={false}
                        className="wf-app-input max-w-48 min-h-9 text-xs"
                      />
                      <button type="submit" className="wf-app-btn wf-app-btn--compact">
                        Save slug
                      </button>
                      {slugStatuses[p.id] ? (
                        <output className="text-xs text-muted-foreground">
                          {slugStatuses[p.id]}
                        </output>
                      ) : null}
                    </form>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <a
                        href={editorHref}
                        className="wf-app-btn wf-app-btn--compact wf-app-btn--primary"
                      >
                        <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Edit in 2D Studio</span>
                      </a>
                      <a
                        href={deckHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="wf-app-btn wf-app-btn--compact"
                      >
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>View Deck</span>
                      </a>
                      {p.githubRepoUrl ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleResyncGithub(p)}
                          className="wf-app-btn wf-app-btn--compact"
                        >
                          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Sync with GitHub</span>
                        </button>
                      ) : null}
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleDuplicate(p.id)}
                        className="wf-app-btn wf-app-btn--compact"
                      >
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Duplicate</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleStartLiveSession(p.id)}
                        className="wf-app-btn wf-app-btn--compact wf-app-btn--success"
                      >
                        <Play className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{isBusy ? 'Starting…' : 'Start Live Session'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setDeleteTarget(p)}
                        className="wf-app-btn wf-app-btn--compact wf-app-btn--danger ml-auto"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Delete</span>
                      </button>
                    </div>
                  </article>
                );
              })
            )}
          </div>
        </section>
      </main>

      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-sm font-extrabold">Delete presentation?</DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Are you sure you want to permanently delete &ldquo;
              {deleteTarget?.title || 'Untitled'}&rdquo;? This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setDeleteTarget(null)}
              className="wf-app-btn wf-app-btn--compact"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleConfirmDelete()}
              className="wf-app-btn wf-app-btn--compact wf-app-btn--danger"
            >
              Delete permanently
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
