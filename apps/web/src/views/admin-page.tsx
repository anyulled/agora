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
import { Badge } from '../components/ui/badge';
import { Button, buttonVariants } from '../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../components/ui/dialog';
import { Input, Label } from '../components/ui/fields';
import {
  cn,
  normalizeAdminToken,
  readSessionStorage,
  stripTrailingSlashes,
  writeSessionStorage,
} from '../lib/utils';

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

  const [tokenValue, setTokenValue] = useState<string>(() => {
    const stored = normalizeAdminToken(readSessionStorage('agora-admin-token'));
    return stored || localDevToken || '';
  });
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
    const storedToken = normalizeAdminToken(readSessionStorage('agora-admin-token'));
    const active = queryToken || storedToken || localDevToken || '';
    if (active) {
      setTokenValue(active);
      writeSessionStorage('agora-admin-token', active);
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
    writeSessionStorage('agora-admin-token', normalized);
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
    <div className="min-h-dvh flex flex-col bg-background text-foreground">
      <header className="sticky top-0 z-30 border-b border-border bg-background/85 backdrop-blur-md">
        <div className="mx-auto flex h-12 max-w-5xl items-center justify-between gap-3 px-4">
          <div className="flex items-center gap-2.5">
            <img
              src="/assets/agora-logo.svg"
              width={98}
              height={28}
              alt="Agora"
              className="h-5 w-auto rounded-xs bg-indigo-950 px-1.5 py-0.5 dark:bg-transparent dark:px-0"
            />
            <h1 className="text-sm font-bold tracking-tight">Agora Admin Console</h1>
          </div>
          <div className="flex items-center gap-2">
            <ThemeToggle />
            <a href={portalHref} className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}>
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Attendee Portal</span>
            </a>
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-4 px-4 py-5">
        <div ref={statusRef} id="status-container" aria-live="polite">
          {statusBanner ? (
            <div
              className={cn(
                'rounded-md border px-3 py-2 text-xs font-medium',
                statusBanner.error
                  ? 'border-destructive/40 bg-destructive/10 text-destructive'
                  : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
              )}
            >
              {statusBanner.text}
            </div>
          ) : null}
        </div>

        <Card aria-labelledby="token-heading">
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between gap-2">
              <CardTitle id="token-heading" className="inline-flex items-center gap-1.5">
                {accessEmail ? (
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" aria-hidden="true" />
                ) : (
                  <KeyRound className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                )}
                Admin Authentication
              </CardTitle>
              {accessEmail ? <Badge variant="success">Cloudflare Access</Badge> : null}
            </div>
            <CardDescription id="token-help-text">
              {accessEmail ? (
                <>
                  Signed in via Cloudflare Access as{' '}
                  <strong className="font-semibold text-foreground">{accessEmail}</strong>.
                  {accessLogoutUrl ? (
                    <a
                      href={accessLogoutUrl}
                      className="ml-2 font-medium text-primary hover:underline"
                    >
                      Sign out
                    </a>
                  ) : null}
                </>
              ) : localDevToken ? (
                'Local development admin session is active automatically. Enter a custom token below to override.'
              ) : (
                'Admin tokens are kept for this browser tab session (sessionStorage) only.'
              )}
            </CardDescription>
          </CardHeader>
          {!accessEmail ? (
            <CardContent>
              <div id="manual-token-controls" className="flex flex-wrap items-end gap-2">
                <div className="min-w-56 flex-1 grid gap-1">
                  <Label htmlFor="admin-token">Admin Bearer Token</Label>
                  <Input
                    ref={tokenInputRef}
                    id="admin-token"
                    type="password"
                    value={tokenValue}
                    onChange={(e) => {
                      const next = normalizeAdminToken(e.target.value);
                      setTokenValue(e.target.value);
                      writeSessionStorage('agora-admin-token', next);
                    }}
                    placeholder="Enter admin token..."
                    autoComplete="off"
                  />
                </div>
                <Button
                  id="btn-save-token"
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleApplyToken}
                >
                  Apply Token
                </Button>
              </div>
            </CardContent>
          ) : null}
        </Card>

        <div className="grid gap-4 lg:grid-cols-2">
          <Card aria-labelledby="upload-deck-heading">
            <CardHeader className="pb-2">
              <CardTitle id="upload-deck-heading" className="inline-flex items-center gap-1.5">
                <FileArchive className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                Upload Reveal.js Deck (ZIP or HTML)
              </CardTitle>
              <CardDescription>
                Upload a Reveal.js archive (.zip) or standalone HTML. Slides, assets, and 2D
                coordinates are extracted automatically.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-2.5">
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
                  'flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed px-4 py-5 text-center transition-colors focus-visible:outline-2 focus-visible:outline-ring',
                  dragOver
                    ? 'border-primary bg-primary/8'
                    : 'border-border bg-secondary/30 hover:border-primary/60 hover:bg-secondary/55',
                )}
              >
                <Upload className="mb-1.5 h-4 w-4 text-primary" aria-hidden="true" />
                <p className="text-xs font-medium">
                  Drag &amp; drop ZIP or HTML deck here, or{' '}
                  <span className="text-primary underline">browse files</span>
                </p>
                <span className="mt-0.5 text-[11px] text-muted-foreground">
                  Accepts .zip archives (index.html, CSS, JS, images) or raw HTML decks
                </span>
              </button>

              {selectedFile ? (
                <p id="file-info" className="text-xs font-medium text-primary">
                  Selected: {selectedFile.name} ({Math.round(selectedFile.size / 1024)} KB)
                </p>
              ) : null}

              <div className="flex flex-wrap gap-2">
                <Input
                  id="upload-deck-title"
                  value={uploadTitle}
                  onChange={(e) => setUploadTitle(e.target.value)}
                  placeholder="Optional title override..."
                  className="min-w-44 flex-1"
                />
                <Button
                  id="btn-upload-deck"
                  type="button"
                  size="sm"
                  disabled={!selectedFile || uploading}
                  onClick={() => void handleUploadDeck()}
                >
                  {uploading ? 'Uploading...' : 'Upload & Parse Deck'}
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card aria-labelledby="github-sync-heading">
            <CardHeader className="pb-2">
              <CardTitle id="github-sync-heading" className="inline-flex items-center gap-1.5">
                <FolderGit2 className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                Import / Sync from GitHub
              </CardTitle>
              <CardDescription>
                Fetch a GitHub repository archive, extract slides &amp; static assets, and map 2D
                coordinates automatically.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-2.5">
              <div className="grid gap-1">
                <Label htmlFor="github-repo-url">GitHub Repository URL *</Label>
                <Input
                  id="github-repo-url"
                  value={githubUrl}
                  onChange={(e) => setGithubUrl(e.target.value)}
                  placeholder="https://github.com/owner/repo"
                  required
                />
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                <div className="grid gap-1">
                  <Label htmlFor="github-branch">Branch</Label>
                  <Input
                    id="github-branch"
                    value={githubBranch}
                    onChange={(e) => setGithubBranch(e.target.value)}
                    placeholder="main"
                  />
                </div>
                <div className="grid gap-1">
                  <Label htmlFor="github-root-folder">Subfolder</Label>
                  <Input
                    id="github-root-folder"
                    value={githubFolder}
                    onChange={(e) => setGithubFolder(e.target.value)}
                    placeholder="e.g. slides"
                  />
                </div>
                <div className="col-span-2 grid gap-1 sm:col-span-1">
                  <Label htmlFor="github-deck-title">Title Override</Label>
                  <Input
                    id="github-deck-title"
                    value={githubTitle}
                    onChange={(e) => setGithubTitle(e.target.value)}
                    placeholder="Optional title"
                  />
                </div>
              </div>
              <div>
                <Button
                  id="btn-github-sync"
                  type="button"
                  size="sm"
                  disabled={syncingGithub}
                  onClick={() => void handleGithubImport()}
                >
                  {syncingGithub ? 'Importing from GitHub...' : 'Import / Sync Deck'}
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>

        <Card aria-labelledby="presentations-heading">
          <CardHeader className="flex-row items-center justify-between pb-2.5">
            <div>
              <CardTitle id="presentations-heading">Presentations</CardTitle>
              <CardDescription>
                Manage revisions, public slugs, 2D Studio authoring, and live rooms.
              </CardDescription>
            </div>
            <Button
              id="btn-refresh-pres"
              type="button"
              variant="outline"
              size="xs"
              onClick={() => void loadPresentations()}
            >
              <RefreshCw className="h-3 w-3" aria-hidden="true" />
              Refresh
            </Button>
          </CardHeader>
          <CardContent id="presentations-list" aria-live="polite" className="grid gap-2.5">
            {loadingList ? (
              <p className="text-xs text-muted-foreground">Loading presentations...</p>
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
                  <div
                    key={p.id}
                    data-id={p.id}
                    className="flex flex-col gap-2.5 rounded-lg border border-border bg-secondary/25 p-3.5"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold tracking-tight">
                          {p.title || 'Untitled'}
                        </h3>
                        {p.description ? (
                          <p className="mt-0.5 text-xs text-muted-foreground">{p.description}</p>
                        ) : null}
                        {p.githubRepoUrl ? (
                          <span className="mt-1 inline-flex items-center gap-1 text-[11px] text-primary">
                            <FolderGit2 className="h-3 w-3" aria-hidden="true" />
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
                        <Badge variant="secondary">
                          {slideCount} {slideCount === 1 ? 'slide' : 'slides'}
                        </Badge>
                        <Badge variant="outline">rev {p.revision || '1'}</Badge>
                      </div>
                    </div>

                    <form
                      onSubmit={(e) => void handleSaveSlug(e, p.id)}
                      className="flex flex-wrap items-center gap-2"
                    >
                      <Label htmlFor={`slug-${p.id}`} className="text-[11px] text-muted-foreground">
                        Public slug
                      </Label>
                      <Input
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
                        className="h-7 max-w-48 font-mono text-[11px]"
                      />
                      <Button type="submit" variant="outline" size="xs">
                        Save slug
                      </Button>
                      {slugStatuses[p.id] ? (
                        <output className="text-[11px] text-muted-foreground">
                          {slugStatuses[p.id]}
                        </output>
                      ) : null}
                    </form>

                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <a
                        href={editorHref}
                        className={cn(buttonVariants({ variant: 'default', size: 'sm' }))}
                      >
                        <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
                        Edit in 2D Studio
                      </a>
                      <a
                        href={deckHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}
                      >
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        View Deck
                      </a>
                      {p.githubRepoUrl ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => void handleResyncGithub(p)}
                        >
                          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                          Sync with GitHub
                        </Button>
                      ) : null}
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isBusy}
                        onClick={() => void handleDuplicate(p.id)}
                      >
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        Duplicate
                      </Button>
                      <Button
                        type="button"
                        variant="success"
                        size="sm"
                        disabled={isBusy}
                        onClick={() => void handleStartLiveSession(p.id)}
                      >
                        <Play className="h-3.5 w-3.5" aria-hidden="true" />
                        {isBusy ? 'Starting...' : 'Start Live Session'}
                      </Button>
                      <Button
                        type="button"
                        variant="destructive"
                        size="sm"
                        disabled={isBusy}
                        onClick={() => setDeleteTarget(p)}
                        className="ml-auto"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Delete
                      </Button>
                    </div>
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>
      </main>

      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-sm font-bold">Delete presentation?</DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Are you sure you want to permanently delete &ldquo;
              {deleteTarget?.title || 'Untitled'}&rdquo;? This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              onClick={() => void handleConfirmDelete()}
            >
              Delete permanently
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
