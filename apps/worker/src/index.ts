import QRCode from 'qrcode';
import {
  ALLOWED_REACTIONS,
  type AssetManifest,
  type AssetManifestEntry,
  type AudienceQuestion,
  type AudienceSafeSessionView,
  type DeckDocument,
  type EditorSlide,
  type NavigationRule,
  type ParticipantIdentity,
  type PollDefinition,
  type PollOption,
  type PollResultsSummary,
  type PollStatus,
  type PollType,
  type Presentation,
  type PresentationBranding,
  type PresentationRevisionStatus,
  type PresentationSession,
  type RatingScaleConfig,
  type Reaction,
  type ReactionCounts,
  type ReactionSummaryPayload,
  type RealtimeEvent,
  type RealtimeEventType,
  type RevealTheme,
  type RevealTransition,
  type SlideMetadata,
  type WordCloudAggregate,
  type WordCloudPrompt,
  type WordCloudStatus,
} from '@agora/contracts';
import {
  buildRatingPollOptions,
  bumpRevision,
  compileDeckToRevealHtml,
  computePresentationRevisionHash,
  computeRatingAverage,
  createAudienceQuestion,
  createDefaultDeckDocument,
  evaluateAdaptiveNavigationRules,
  extractDeckDocumentFromHtml,
  isSlideRevealed,
  isValidRevealTheme,
  isValidRevealTransition,
  normalizeDeckSlides,
  parseRevealDeckHtml,
  sha256Hex,
  sortQuestions,
  startScheduledSession,
  updateQuestionStatus,
} from '@agora/domain';
import {
  PresenterAppController,
  renderPresenterViewHtml,
  renderProjectorViewHtml,
} from '../../presenter/src/index';
import type {
  LocalD1Database,
  LocalDurableObjectNamespace,
  LocalDurableObjectState,
  LocalR2Bucket,
} from './cloudflare-emulator';
import { normalizeTeamDomain, verifyCloudflareAccessJwt } from './cloudflare-access';
import { renderDeckEditorPageShell } from './editor-shell';
import { AGORA_OPENAPI_SPEC, renderOpenApiDocsHtml } from './openapi';
import { LIVE_SESSION_SCHEMA } from './session-schema';
import {
  injectAgoraRevealPlugin,
  renderAdminPageShell,
  renderAgoraRevealPluginJs,
  renderAudiencePageShell,
  renderAudienceSessionNotFoundPage,
  renderLandingPageShell,
  renderProjectorDeckPageShell,
} from './web-shells';
import {
  getMimeType,
  isZipBuffer,
  parseGitHubUrl,
  resolveDeckEntryAndNormalize,
  unpackArchive,
  unzipArchive,
  type ZipEntry,
} from './zip-parser';

export * from './cloudflare-access';
export * from './cloudflare-emulator';
export * from './openapi';
export * from './web-shells';
export * from './zip-parser';

export interface WorkerEnv {
  ADMIN_TOKEN?: string;
  ENVIRONMENT?: string;
  PUBLIC_ORIGIN?: string;
  ADMIN_ORIGIN?: string;
  CF_ACCESS_TEAM_DOMAIN?: string;
  CF_ACCESS_AUD?: string;
  DB?: LocalD1Database | Record<string, unknown>;
  ASSETS_BUCKET?: LocalR2Bucket | Record<string, unknown>;
  SESSION_COORDINATOR?: LocalDurableObjectNamespace | SessionNamespace;
}

interface SessionNamespace {
  getByName(sessionId: string): { fetch(request: Request): Promise<Response> };
}

type SessionState = Pick<LocalDurableObjectState, 'storage'> &
  Partial<Pick<LocalDurableObjectState, 'acceptWebSocket'>>;

interface LiveSessionScope {
  id: string;
  state: SessionState;
}

interface LiveSessionContext {
  id: { name?: string };
  storage: SessionState['storage'];
}

function generateSecureId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID().slice(0, 8)
      : Date.now().toString(36);
  return `${prefix}-${Date.now()}-${rand}`;
}

export interface AgoraWorkerAppOptions {
  adminToken?: string;
  allowedOrigins?: string[];
  maxQuestionsPerWindow?: number;
  maxReactionsPerWindow?: number;
  rateWindowMs?: number;
  jwksFetch?: typeof fetch;
}

export function sanitizeText(input: string): string {
  const withoutControls = Array.from(input)
    .filter((character) => {
      const codePoint = character.codePointAt(0) ?? 0;
      return codePoint > 0x1f && codePoint !== 0x7f;
    })
    .join('');
  return withoutControls.trim();
}

export function normalizeWordCloudTerm(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .slice(0, 50);
}

export class InMemoryAgoraStore {
  public presentations = new Map<string, Presentation>();
  public slides = new Map<string, SlideMetadata[]>();
  public navigationRules = new Map<string, NavigationRule[]>();
  public assets = new Map<string, AssetManifestEntry[]>();
  public assetBlobs = new Map<string, { bytes: Uint8Array; contentType: string }>();

  public sessions = new Map<string, PresentationSession>();
  public participants = new Map<string, ParticipantIdentity>();
  public participantTokens = new Map<string, string>(); // token -> participantId
  public presenterTokens = new Map<string, string>(); // sessionId -> presenterToken

  public questions = new Map<string, AudienceQuestion[]>(); // sessionId -> questions
  public questionUpvotes = new Map<string, Set<string>>(); // questionId -> Set<participantId>
  public reactions = new Map<string, Map<string, ReactionCounts>>(); // sessionId -> slideId -> counts
  public polls = new Map<string, PollDefinition[]>(); // sessionId -> polls
  public pollVotes = new Map<string, Map<string, string[]>>(); // pollId -> participantId -> selectedOptionIds
  public wordClouds = new Map<string, WordCloudPrompt[]>(); // sessionId -> prompts
  public wordCloudSubmissions = new Map<string, { participantId: string; term: string }[]>(); // promptId -> submissions
  public processedEvents = new Map<string, Set<string>>(); // sessionId -> Set<eventId>
}

class RateLimiter {
  private records = new Map<string, number[]>();

  public check(key: string, limit: number, windowMs: number): boolean {
    const now = Date.now();
    const timestamps = (this.records.get(key) || []).filter((t) => now - t < windowMs);
    if (timestamps.length >= limit) {
      this.records.set(key, timestamps);
      return false;
    }
    timestamps.push(now);
    this.records.set(key, timestamps);
    return true;
  }
}

export class SessionCoordinatorDO {
  private sockets = new Set<WebSocket>();
  private socketTokens = new Map<WebSocket, string | null>();
  private store: InMemoryAgoraStore;
  private sessionId: string;
  private allowedOrigins: string[];
  private reactionBatchTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingReactionSlides = new Set<string>();
  private reactionBatchIntervalMs = 500;
  private reactionRateLimiter = new RateLimiter();

  constructor(
    sessionId: string,
    store: InMemoryAgoraStore,
    allowedOrigins: string[] = ['*'],
    private readonly onSlideChanged?: (session: PresentationSession, env?: WorkerEnv) => void,
  ) {
    this.sessionId = sessionId;
    this.store = store;
    this.allowedOrigins = allowedOrigins;
  }

  public validateOrigin(origin: string | null): boolean {
    if (this.allowedOrigins.includes('*')) return true;
    if (!origin) return false;
    return this.allowedOrigins.includes(origin);
  }

  public handleConnection(
    ws: WebSocket,
    origin: string | null,
    authToken: string | null = null,
    env?: WorkerEnv,
  ): boolean {
    if (!this.validateOrigin(origin)) {
      ws.close(1008, 'Origin not allowed');
      return false;
    }

    this.sockets.add(ws);
    this.socketTokens.set(ws, authToken);

    ws.addEventListener?.('message', (event: MessageEvent) => {
      if (typeof event.data === 'string') {
        this.handleMessage(ws, event.data, undefined, env);
      }
    });

    // SPEC-002: Restore authoritative session state snapshot upon WebSocket connection/reconnection
    const session = this.store.sessions.get(this.sessionId);
    if (session) {
      const snapshotEvent: RealtimeEvent<PresentationSession> = {
        id: generateSecureId('evt-restore'),
        type: 'session.state',
        sessionId: this.sessionId,
        timestamp: new Date().toISOString(),
        payload: session,
      };
      try {
        if (ws.readyState === undefined || ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify(snapshotEvent));
        }
      } catch {
        // Ignore send errors on mock sockets
      }
    }

    return true;
  }

  public handleMessage(
    ws: WebSocket,
    rawMessage: string,
    overrideToken?: string | null,
    env?: WorkerEnv,
  ): boolean {
    let parsed: {
      id?: string;
      type?: string;
      token?: string;
      payload?: Record<string, unknown>;
    } | null = null;

    try {
      parsed = JSON.parse(rawMessage);
    } catch {
      return false;
    }

    if (!parsed || typeof parsed !== 'object') return false;

    if (parsed.type === 'slide.changed') {
      const expectedToken = this.store.presenterTokens.get(this.sessionId);
      const candidateToken =
        overrideToken ??
        (typeof parsed.token === 'string' ? parsed.token : null) ??
        this.socketTokens.get(ws) ??
        null;

      if (!expectedToken || !candidateToken || candidateToken !== expectedToken) {
        const errorEvent: RealtimeEvent<{ code: string; message: string }> = {
          id: generateSecureId('evt-err'),
          type: 'error',
          sessionId: this.sessionId,
          timestamp: new Date().toISOString(),
          payload: {
            code: 'UNAUTHORIZED_NAVIGATION',
            message: 'Unauthorized: Presenter authentication required',
          },
        };
        try {
          if (ws.readyState === undefined || ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify(errorEvent));
          }
        } catch {
          // Ignore send error
        }
        return false;
      }

      const session = this.store.sessions.get(this.sessionId);
      if (!session || session.status !== 'live') {
        return false;
      }

      const payload = parsed.payload ?? {};
      const slideId = typeof payload.slideId === 'string' ? payload.slideId.trim() : '';
      if (!slideId) return false;

      const horizontalIndex =
        typeof payload.horizontalIndex === 'number' ? payload.horizontalIndex : 0;
      const verticalIndex = typeof payload.verticalIndex === 'number' ? payload.verticalIndex : 0;
      const timestamp =
        typeof payload.timestamp === 'string' ? payload.timestamp : new Date().toISOString();

      const changed = session.currentSlideId !== slideId;
      session.currentSlideId = slideId;
      // SPEC-003: Backward slide navigation maintains previously revealed slide status
      if (!session.revealedSlideIds.includes(slideId)) {
        session.revealedSlideIds.push(slideId);
      }

      const presentation = this.store.presentations.get(session.presentationId);
      if (presentation?.endingSlideId === slideId && !session.pdfDownloadUnlocked) {
        session.pdfDownloadUnlocked = true;
      }

      const eventId =
        typeof parsed.id === 'string' && parsed.id ? parsed.id : generateSecureId('evt');

      this.broadcast({
        id: eventId,
        type: 'slide.changed',
        sessionId: this.sessionId,
        timestamp,
        payload: {
          slideId,
          horizontalIndex,
          verticalIndex,
          timestamp,
          revealedSlideIds: session.revealedSlideIds,
        },
      });
      if (changed) this.onSlideChanged?.(session, env);
      return true;
    }

    if (parsed.type === 'reaction.added') {
      const candidateToken =
        overrideToken ??
        (typeof parsed.token === 'string' ? parsed.token : null) ??
        this.socketTokens.get(ws) ??
        null;

      const session = this.store.sessions.get(this.sessionId);
      if (!session || session.status !== 'live') {
        return false;
      }

      const participantKey = candidateToken ?? 'anonymous';
      if (!this.reactionRateLimiter.check(`react:${participantKey}`, 10, 1000)) {
        const errorEvent: RealtimeEvent<{ code: string; message: string }> = {
          id: generateSecureId('evt-err'),
          type: 'error',
          sessionId: this.sessionId,
          timestamp: new Date().toISOString(),
          payload: {
            code: 'RATE_LIMIT_EXCEEDED',
            message: 'Reaction rate limit exceeded. Please slow down.',
          },
        };
        try {
          if (ws.readyState === undefined || ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify(errorEvent));
          }
        } catch {
          // Ignore
        }
        return false;
      }

      const payload = parsed.payload ?? {};
      const slideId = typeof payload.slideId === 'string' ? payload.slideId.trim() : '';
      const reaction = payload.reaction as Reaction;

      if (!slideId || !reaction || !ALLOWED_REACTIONS.includes(reaction)) {
        return false;
      }

      if (!session.revealedSlideIds.includes(slideId)) {
        const errorEvent: RealtimeEvent<{ code: string; message: string }> = {
          id: generateSecureId('evt-err'),
          type: 'error',
          sessionId: this.sessionId,
          timestamp: new Date().toISOString(),
          payload: {
            code: 'SLIDE_NOT_REVEALED',
            message: 'Cannot react to unrevealed slide',
          },
        };
        try {
          if (ws.readyState === undefined || ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify(errorEvent));
          }
        } catch {
          // Ignore
        }
        return false;
      }

      this.recordReaction(slideId, reaction);
      return true;
    }

    return false;
  }

  public recordReaction(slideId: string, reaction: Reaction): ReactionCounts {
    let sessionReactions = this.store.reactions.get(this.sessionId);
    if (!sessionReactions) {
      sessionReactions = new Map();
      this.store.reactions.set(this.sessionId, sessionReactions);
    }

    const currentCounts: ReactionCounts = sessionReactions.get(slideId) || {
      '👍': 0,
      '🤔': 0,
      '❤️': 0,
      '😴': 0,
    };

    currentCounts[reaction] = (currentCounts[reaction] ?? 0) + 1;
    sessionReactions.set(slideId, currentCounts);

    this.pendingReactionSlides.add(slideId);

    if (!this.reactionBatchTimer) {
      this.reactionBatchTimer = setTimeout(() => {
        this.flushReactionSummaries();
      }, this.reactionBatchIntervalMs);
    }

    return currentCounts;
  }

  public flushReactionSummaries(): void {
    if (this.reactionBatchTimer) {
      clearTimeout(this.reactionBatchTimer);
      this.reactionBatchTimer = null;
    }

    if (this.pendingReactionSlides.size === 0) return;

    const sessionReactions = this.store.reactions.get(this.sessionId);
    for (const slideId of this.pendingReactionSlides) {
      const counts = sessionReactions?.get(slideId) || {
        '👍': 0,
        '🤔': 0,
        '❤️': 0,
        '😴': 0,
      };
      this.broadcastSlideReactionSummary(slideId, counts);
    }

    this.pendingReactionSlides.clear();
  }

  public broadcastSlideReactionSummary(slideId: string, counts: ReactionCounts): void {
    const event: RealtimeEvent<ReactionSummaryPayload> = {
      id: generateSecureId('evt-react-sum'),
      type: 'reaction.summary',
      sessionId: this.sessionId,
      timestamp: new Date().toISOString(),
      payload: {
        slideId,
        counts: { ...counts },
        timestamp: new Date().toISOString(),
      },
    };
    this.broadcast(event);
  }

  public destroy(): void {
    if (this.reactionBatchTimer) {
      clearTimeout(this.reactionBatchTimer);
      this.reactionBatchTimer = null;
    }
    this.sockets.clear();
    this.socketTokens.clear();
  }

  public removeConnection(ws: WebSocket): void {
    this.sockets.delete(ws);
    this.socketTokens.delete(ws);
  }

  public isEventProcessed(eventId: string): boolean {
    const set = this.store.processedEvents.get(this.sessionId);
    return set ? set.has(eventId) : false;
  }

  public markEventProcessed(eventId: string): void {
    let set = this.store.processedEvents.get(this.sessionId);
    if (!set) {
      set = new Set();
      this.store.processedEvents.set(this.sessionId, set);
    }
    set.add(eventId);
  }

  public broadcast<T>(event: RealtimeEvent<T>): void {
    this.markEventProcessed(event.id);
    const serialized = JSON.stringify(event);
    for (const socket of this.sockets) {
      try {
        if (socket.readyState === undefined || socket.readyState === WebSocket.OPEN) {
          socket.send(serialized);
        }
      } catch {
        this.sockets.delete(socket);
        this.socketTokens.delete(socket);
      }
    }
  }

  public broadcastToPresenters<T>(event: RealtimeEvent<T>): void {
    const presenterToken = this.store.presenterTokens.get(this.sessionId);
    if (!presenterToken) return;

    this.markEventProcessed(event.id);
    const serialized = JSON.stringify(event);
    for (const socket of this.sockets) {
      if (this.socketTokens.get(socket) !== presenterToken) continue;
      try {
        if (socket.readyState === undefined || socket.readyState === WebSocket.OPEN) {
          socket.send(serialized);
        }
      } catch {
        this.sockets.delete(socket);
        this.socketTokens.delete(socket);
      }
    }
  }

  public getActiveConnectionCount(): number {
    return this.sockets.size;
  }
}

function jsonResponse(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
  });
}

function errorResponse(message: string, status = 400): Response {
  return jsonResponse({ error: message }, status);
}

function htmlResponse(markup: string, status = 200): Response {
  return new Response(markup, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'SAMEORIGIN',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
    },
  });
}

function serializeInlineJson(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}

function getPresenterToken(request: Request, queryToken?: string | null): string | null {
  if (queryToken?.trim()) {
    return queryToken.trim();
  }

  const authHeader = request.headers.get('Authorization');
  const customHeader = request.headers.get('x-presenter-token');
  return authHeader?.startsWith('Bearer ')
    ? authHeader.slice(7).trim()
    : (customHeader?.trim() ?? null);
}

interface PresenterPagePayload {
  sessionId: string;
  slides: SlideMetadata[];
  viewState: ReturnType<PresenterAppController['getViewState']>;
}

interface ProjectorPagePayload {
  sessionId: string;
  slides: SlideMetadata[];
  viewState: ReturnType<PresenterAppController['getProjectorViewState']>;
}

function buildAssetManifest(
  presentationId: string,
  revision: string,
  assets: AssetManifestEntry[],
): AssetManifest {
  const manifest: AssetManifest = {
    presentationId,
    revision,
    slidePngs: {},
  };

  for (const asset of assets) {
    if (asset.kind === 'slide-png' && asset.slideId) {
      manifest.slidePngs[asset.slideId] = asset;
      continue;
    }
    if (asset.kind === 'deck-pdf') {
      manifest.deckPdf = asset;
    }
  }

  return manifest;
}

function buildPresenterController(
  store: InMemoryAgoraStore,
  session: PresentationSession,
  presentation: Presentation,
): PresenterAppController {
  const assets = (store.assets.get(session.presentationId) || []).filter(
    (asset) => asset.revision === session.presentationRevision,
  );
  const controller = new PresenterAppController(
    session,
    presentation,
    buildAssetManifest(session.presentationId, session.presentationRevision, assets),
  );

  controller.syncQuestions(store.questions.get(session.id) || []);

  const reactionMap = store.reactions.get(session.id) || new Map<string, ReactionCounts>();
  for (const [slideId, counts] of reactionMap.entries()) {
    controller.handleRealtimeEvent({
      id: generateSecureId('evt-page-react'),
      type: 'reaction.summary',
      sessionId: session.id,
      timestamp: new Date().toISOString(),
      payload: { slideId, counts },
    });
  }

  return controller;
}

function buildPresenterPagePayload(
  store: InMemoryAgoraStore,
  session: PresentationSession,
  presentation: Presentation,
): PresenterPagePayload {
  const controller = buildPresenterController(store, session, presentation);
  return {
    sessionId: session.id,
    slides: [...(presentation.slides || [])],
    viewState: controller.getViewState(),
  };
}

function buildProjectorPagePayload(
  store: InMemoryAgoraStore,
  session: PresentationSession,
  presentation: Presentation,
): ProjectorPagePayload {
  const controller = buildPresenterController(store, session, presentation);
  return {
    sessionId: session.id,
    slides: [...(presentation.slides || [])],
    viewState: controller.getProjectorViewState(),
  };
}

function renderPresenterPageFragment(payload: PresenterPagePayload): string {
  return `${renderPresenterViewHtml(payload.viewState)}
<script id="agora-page-state" type="application/json">${serializeInlineJson(payload)}</script>`;
}

function renderProjectorPageFragment(payload: ProjectorPagePayload): string {
  return `${renderProjectorViewHtml(payload.viewState)}
<script id="agora-page-state" type="application/json">${serializeInlineJson(payload)}</script>`;
}

function renderPresenterPageShell(sessionId: string): string {
  const safeSessionId = serializeInlineJson(sessionId);
  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Agora Presenter Console</title>
    <style>
      :root {
        color-scheme: dark;
        --color-bg: #090d16;
        --color-surface: #131b2e;
        --color-surface-strong: #18243a;
        --color-border: #23314d;
        --color-text: #f8fafc;
        --color-muted: #94a3b8;
        --color-primary: #3b82f6;
        --color-danger: #ef4444;
        --color-success: #10b981;
        font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        min-height: 100vh;
        background: radial-gradient(circle at top, #162239 0%, #090d16 58%);
        color: var(--color-text);
      }
      .page {
        min-height: 100vh;
        display: grid;
        grid-template-rows: auto 1fr;
      }
      .page-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 1rem;
        padding: 1rem 1.5rem;
        background: rgba(9, 13, 22, 0.92);
        border-bottom: 1px solid rgba(35, 49, 77, 0.9);
        position: sticky;
        top: 0;
        z-index: 10;
        backdrop-filter: blur(10px);
      }
      .page-title { margin: 0; font-size: 1.1rem; }
      .page-status {
        display: inline-flex;
        align-items: center;
        gap: 0.5rem;
        color: var(--color-muted);
        font-size: 0.95rem;
      }
      .page-status strong { color: var(--color-text); }
      .status-pill {
        display: inline-flex;
        width: 0.75rem;
        height: 0.75rem;
        border-radius: 999px;
        background: var(--color-success);
      }
      .status-pill[data-connected="false"] { background: var(--color-danger); }
      .page-content { padding: 1rem; }
      .presenter-console {
        min-height: calc(100vh - 96px);
      }
      .console-body {
        display: grid;
        grid-template-columns: minmax(0, 1fr) 340px;
        gap: 1rem;
      }
      .slide-viewport,
      .presenter-sidebar,
      .suggestion-banner {
        border: 1px solid var(--color-border);
        border-radius: 18px;
        background: rgba(19, 27, 46, 0.92);
      }
      .slide-viewport {
        min-height: 520px;
        padding: 2rem;
        display: grid;
        place-items: center;
        text-align: center;
        position: relative;
        overflow: hidden;
      }
      .slide-title-display {
        margin: 0;
        font-size: clamp(2rem, 4vw, 3.4rem);
        line-height: 1.05;
      }
      .coordinates-indicator {
        color: var(--color-muted);
        margin-top: 0.75rem;
        font-size: 0.95rem;
      }
      .presenter-sidebar {
        padding: 1.25rem;
        display: flex;
        flex-direction: column;
        gap: 1.25rem;
      }
      .session-join-banner,
      .metrics-hud,
      .session-management {
        background: rgba(24, 36, 58, 0.9);
        border: 1px solid rgba(35, 49, 77, 0.85);
        border-radius: 14px;
        padding: 1rem;
      }
      .metrics-hud {
        display: grid;
        gap: 0.85rem;
      }
      .metric-item {
        display: flex;
        justify-content: space-between;
        align-items: baseline;
        gap: 1rem;
      }
      .metric-label,
      .pdf-status,
      .qa-hint,
      .question-meta,
      .presenter-join-url,
      .suggestion-content span {
        color: var(--color-muted);
      }
      .metric-value {
        font-size: 1.6rem;
      }
      .reactions-hud {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 0.65rem;
      }
      .reactions-hud span,
      .btn-confirm,
      .btn-dismiss,
      .dpad-btn,
      .btn-complete-session,
      .btn-back,
      .btn-status {
        min-height: 44px;
      }
      .reactions-hud span {
        display: inline-flex;
        justify-content: center;
        align-items: center;
        padding: 0.65rem;
        border-radius: 10px;
        background: rgba(9, 13, 22, 0.72);
      }
      .dpad-container {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 0.6rem;
        width: 100%;
        max-width: 220px;
        margin: 0 auto;
      }
      button {
        appearance: none;
        border: 1px solid transparent;
        border-radius: 12px;
        background: var(--color-primary);
        color: var(--color-text);
        font: inherit;
        font-weight: 600;
        cursor: pointer;
        padding: 0.7rem 0.95rem;
      }
      button:disabled {
        cursor: not-allowed;
        opacity: 0.35;
      }
      button:focus-visible,
      a:focus-visible {
        outline: 2px solid #f8fafc;
        outline-offset: 2px;
      }
      .dpad-btn {
        background: rgba(9, 13, 22, 0.8);
        border-color: var(--color-border);
        font-size: 1.15rem;
      }
      .btn-complete-session,
      .btn-status[data-action="qa-mark-dismissed"] {
        background: var(--color-danger);
      }
      .btn-status,
      .btn-back,
      .btn-dismiss {
        background: rgba(9, 13, 22, 0.8);
        border-color: var(--color-border);
      }
      .btn-confirm,
      .btn-status[data-action="qa-mark-answered"] {
        background: var(--color-success);
      }
      .suggestion-banner {
        margin-bottom: 1rem;
        padding: 1rem 1.1rem;
        display: flex;
        justify-content: space-between;
        gap: 1rem;
        align-items: center;
      }
      .suggestion-actions,
      .qa-detail-header,
      .qa-status-controls {
        display: flex;
        gap: 0.6rem;
        align-items: center;
        flex-wrap: wrap;
      }
      .qa-detail-view,
      .qa-list-view {
        width: min(100%, 860px);
        margin-top: 1.25rem;
        padding: 1rem;
        border-radius: 14px;
        background: rgba(9, 13, 22, 0.7);
        border: 1px solid rgba(35, 49, 77, 0.85);
      }
      .question-featured h3 {
        margin-bottom: 0.5rem;
      }
      .slide-static-img {
        max-width: 100%;
        border-radius: 12px;
      }
      .presenter-qr-code {
        width: 140px;
        height: 140px;
        max-width: 100%;
        background: #ffffff;
        border-radius: 10px;
      }
      .session-management {
        display: grid;
        gap: 0.8rem;
      }
      .page-error {
        margin: 1rem 0 0;
        padding: 0.85rem 1rem;
        border: 1px solid rgba(239, 68, 68, 0.5);
        border-radius: 12px;
        background: rgba(127, 29, 29, 0.3);
        color: #fecaca;
      }
      .interactions-grid {
        margin-top: 1rem;
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
        gap: 1rem;
      }
      .interaction-card {
        border: 1px solid var(--color-border);
        border-radius: 18px;
        background: rgba(19, 27, 46, 0.92);
        padding: 1.15rem;
        display: grid;
        gap: 0.75rem;
        align-content: start;
      }
      .interaction-card h2, .interaction-card h3 { margin: 0; font-size: 1.05rem; }
      .interaction-card input, .interaction-card select, .interaction-card textarea {
        width: 100%;
        padding: 0.55rem 0.7rem;
        border-radius: 8px;
        border: 1px solid var(--color-border);
        background: #090d16;
        color: var(--color-text);
        font: inherit;
      }
      .interaction-item {
        padding: 0.7rem;
        border-radius: 10px;
        background: rgba(9, 13, 22, 0.72);
        border: 1px solid rgba(35, 49, 77, 0.8);
        display: grid;
        gap: 0.45rem;
      }
      .interaction-actions { display: flex; flex-wrap: wrap; gap: 0.45rem; }
      .interaction-actions button { padding: 0.4rem 0.75rem; font-size: 0.85rem; }
      a { color: #93c5fd; }
      @media (max-width: 1024px) {
        .console-body { grid-template-columns: 1fr; }
      }
    </style>
  </head>
  <body>
    <div class="page">
      <header class="page-header">
        <div>
          <p class="page-status"><span class="status-pill" data-connected="true" id="status-pill"></span><strong id="status-text">Connected</strong></p>
          <h1 class="page-title">Agora Presenter Console</h1>
        </div>
        <p class="page-status">Use arrow keys or the directional pad to move through the deck.</p>
      </header>
      <main class="page-content">
        <div id="page-root" aria-live="polite"></div>
        <section id="presenter-interactions-panel" class="interactions-grid" aria-label="Live Audience Interactions">
          <div class="interaction-card">
            <h2>Polls &amp; Rating Scales</h2>
            <form id="pres-poll-form" style="display: grid; gap: 0.5rem;">
              <input id="pres-poll-question" type="text" placeholder="Poll or rating question..." required />
              <select id="pres-poll-type">
                <option value="single-choice">Single Choice</option>
                <option value="multiple-choice">Multiple Choice</option>
                <option value="binary">Yes / No</option>
                <option value="rating">Rating Scale (1–5)</option>
              </select>
              <textarea id="pres-poll-options" rows="2" placeholder="Choices (one per line)">Option A&#10;Option B</textarea>
              <div id="pres-rating-labels" style="display: none; grid-template-columns: 1fr 1fr; gap: 0.45rem;">
                <input id="pres-rating-min-label" type="text" placeholder="Low label (e.g. Poor)" />
                <input id="pres-rating-max-label" type="text" placeholder="High label (e.g. Great)" />
              </div>
              <button type="submit">Create &amp; Open Poll</button>
            </form>
            <div id="pres-polls-list" style="display: grid; gap: 0.5rem;"></div>
          </div>
          <div class="interaction-card">
            <h2>Word Clouds</h2>
            <form id="pres-wc-form" style="display: flex; gap: 0.5rem;">
              <input id="pres-wc-prompt" type="text" placeholder="Word cloud prompt..." required style="flex: 1;" />
              <button type="submit">Launch</button>
            </form>
            <div id="pres-wc-list" style="display: grid; gap: 0.5rem;"></div>
          </div>
          <div class="interaction-card">
            <h2>Session Q&amp;A</h2>
            <div id="pres-qa-list" style="display: grid; gap: 0.5rem;"></div>
          </div>
        </section>
        <div id="page-error" class="page-error" hidden></div>
      </main>
    </div>
    <script>
      const sessionId = ${safeSessionId};
      const presenterToken = new URLSearchParams(window.location.search).get('token') || '';
      const statusPill = document.getElementById('status-pill');
      const statusText = document.getElementById('status-text');
      const root = document.getElementById('page-root');
      const errorNode = document.getElementById('page-error');
      let pageState = null;
      let ws = null;
      let retryAttempt = 0;
      let pollIntervalId = null;

      function setConnectionStatus(connected) {
        statusPill.dataset.connected = connected ? 'true' : 'false';
        statusText.textContent = connected ? 'Connected' : 'Reconnecting';
      }

      function showError(message) {
        errorNode.hidden = false;
        errorNode.textContent = message;
      }

      function clearError() {
        errorNode.hidden = true;
        errorNode.textContent = '';
      }

      function getFragmentUrl() {
        const next = new URL(window.location.href);
        next.searchParams.set('fragment', '1');
        return next.toString();
      }

      function getHeaders() {
        return presenterToken ? { 'x-presenter-token': presenterToken } : {};
      }

      function findTargetSlide(action) {
        if (!pageState?.viewState) return null;
        const { horizontalIndex, verticalIndex } = pageState.viewState;
        if (action === 'nav-left') {
          return pageState.slides.find((slide) => slide.horizontalIndex === horizontalIndex - 1 && slide.verticalIndex === 0) || null;
        }
        if (action === 'nav-right') {
          return pageState.slides.find((slide) => slide.horizontalIndex === horizontalIndex + 1 && slide.verticalIndex === 0) || null;
        }
        if (action === 'nav-up') {
          return pageState.slides.find((slide) => slide.horizontalIndex === horizontalIndex && slide.verticalIndex === verticalIndex - 1) || null;
        }
        if (action === 'nav-down') {
          return pageState.slides.find((slide) => slide.horizontalIndex === horizontalIndex && slide.verticalIndex === verticalIndex + 1) || null;
        }
        return null;
      }

      async function refreshInteractions() {
        const res = await fetch('/api/v1/sessions/' + encodeURIComponent(sessionId), { headers: getHeaders() });
        if (!res.ok) return;
        const data = await res.json().catch(() => null);
        if (!data) return;

        const escHtml = (v) => String(v ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
        const pollsEl = document.getElementById('pres-polls-list');
        const wcEl = document.getElementById('pres-wc-list');
        const qaEl = document.getElementById('pres-qa-list');

        const polls = data.activePolls || [];
        pollsEl.innerHTML = polls.length === 0
          ? '<p class="qa-hint">No polls yet.</p>'
          : polls.map((p) => {
              const avg = p.type === 'rating' && typeof p.averageRating === 'number' ? ' · ★ ' + p.averageRating : '';
              return '<div class="interaction-item">' +
                '<strong>' + escHtml(p.question) + '</strong>' +
                '<span class="qa-hint">' + escHtml(p.type) + ' · ' + escHtml(p.status) + ' · ' + (p.totalResponses || 0) + ' votes' + avg + '</span>' +
                '<div class="interaction-actions">' +
                  (p.status === 'open'
                    ? '<button type="button" data-action="poll-close" data-id="' + escHtml(p.pollId) + '">Close</button>'
                    : '<button type="button" data-action="poll-open" data-id="' + escHtml(p.pollId) + '">Open</button>') +
                  (!p.resultsRevealed
                    ? '<button type="button" data-action="poll-reveal" data-id="' + escHtml(p.pollId) + '">Reveal</button>'
                    : '<span class="qa-hint">Revealed</span>') +
                '</div>' +
              '</div>';
            }).join('');

        const wcs = data.activeWordClouds || [];
        wcEl.innerHTML = wcs.length === 0
          ? '<p class="qa-hint">No word clouds yet.</p>'
          : wcs.map((wc) => {
              const topTerms = (wc.terms || []).slice(0, 5).map((t) => escHtml(t.term) + ' (' + t.count + ')').join(', ');
              return '<div class="interaction-item">' +
                '<strong>' + escHtml(wc.prompt || 'Word Cloud') + '</strong>' +
                '<span class="qa-hint">' + escHtml(wc.status) + ' · ' + (wc.totalSubmissions || 0) + ' submissions' + (topTerms ? ' — ' + topTerms : '') + '</span>' +
                '<div class="interaction-actions">' +
                  (wc.status === 'open'
                    ? '<button type="button" data-action="wc-close" data-id="' + escHtml(wc.promptId) + '">Close</button>'
                    : '<button type="button" data-action="wc-open" data-id="' + escHtml(wc.promptId) + '">Open</button>') +
                  '<button type="button" data-action="wc-reset" data-id="' + escHtml(wc.promptId) + '">Reset</button>' +
                '</div>' +
              '</div>';
            }).join('');

        const qs = data.questions || [];
        qaEl.innerHTML = qs.length === 0
          ? '<p class="qa-hint">No questions submitted yet.</p>'
          : qs.map((q) =>
              '<div class="interaction-item">' +
                '<div><strong>' + escHtml(q.content) + '</strong></div>' +
                '<span class="qa-hint">▲ ' + (q.upvotes || 0) + ' · ' + escHtml(q.participantName || 'Anonymous') + ' · ' + escHtml(q.status) + '</span>' +
                '<div class="interaction-actions">' +
                  '<button type="button" class="btn-status" data-action="qa-mark-answered" data-id="' + escHtml(q.id) + '">Answered</button>' +
                  '<button type="button" class="btn-status" data-action="qa-mark-dismissed" data-id="' + escHtml(q.id) + '">Dismiss</button>' +
                '</div>' +
              '</div>'
            ).join('');
      }

      async function refreshPage() {
        const response = await fetch(getFragmentUrl(), { headers: getHeaders() });
        if (!response.ok) {
          throw new Error('Failed to refresh presenter view: ' + response.status + ' ' + response.statusText);
        }
        root.innerHTML = await response.text();
        const stateNode = document.getElementById('agora-page-state');
        pageState = stateNode ? JSON.parse(stateNode.textContent || 'null') : null;
        clearError();
        setConnectionStatus(true);
        await refreshInteractions();
      }

      async function postJson(path, body) {
        const response = await fetch(path, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...getHeaders() },
          body: JSON.stringify(body || {}),
        });
        if (!response.ok) {
          const payload = await response.json().catch(() => ({}));
          throw new Error(payload.error || ('Request failed: ' + response.status));
        }
        return response.json().catch(() => null);
      }

      async function handleAction(action, id) {
        if (action === 'complete-session') {
          await postJson('/api/v1/sessions/' + encodeURIComponent(sessionId) + '/complete', {});
          await refreshPage();
          return;
        }
        if (action === 'qa-mark-answered' || action === 'qa-mark-dismissed') {
          const status = action === 'qa-mark-answered' ? 'answered' : 'dismissed';
          const response = await fetch('/api/v1/sessions/' + encodeURIComponent(sessionId) + '/questions/' + encodeURIComponent(id) , {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', ...getHeaders() },
            body: JSON.stringify({ status }),
          });
          if (!response.ok) {
            const payload = await response.json().catch(() => ({}));
            throw new Error(payload.error || ('Request failed: ' + response.status));
          }
          await refreshPage();
          return;
        }
        if (action === 'qa-back') {
          await refreshPage();
          return;
        }
        if (action === 'poll-open' || action === 'poll-close' || action === 'poll-reveal') {
          const verb = action.replace('poll-', '');
          await postJson('/api/v1/sessions/' + encodeURIComponent(sessionId) + '/polls/' + encodeURIComponent(id) + '/' + verb, {});
          await refreshInteractions();
          return;
        }
        if (action === 'wc-open' || action === 'wc-close' || action === 'wc-reset') {
          const verb = action.replace('wc-', '');
          await postJson('/api/v1/sessions/' + encodeURIComponent(sessionId) + '/wordclouds/' + encodeURIComponent(id) + '/' + verb, {});
          await refreshInteractions();
          return;
        }
        const target = findTargetSlide(action);
        if (!target) {
          return;
        }
        await postJson('/api/v1/sessions/' + encodeURIComponent(sessionId) + '/slide', {
          slideId: target.id,
          horizontalIndex: target.horizontalIndex,
          verticalIndex: target.verticalIndex,
        });
        await refreshPage();
      }

      function connectWebSocket() {
        if (!presenterToken) {
          setConnectionStatus(false);
          showError('Presenter token is required to open the live presenter view.');
          return;
        }
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const socketUrl = protocol + '//' + window.location.host + '/api/v1/sessions/' + encodeURIComponent(sessionId) + '/ws?token=' + encodeURIComponent(presenterToken);
        ws = new WebSocket(socketUrl);
        ws.addEventListener('open', () => {
          retryAttempt = 0;
          setConnectionStatus(true);
        });
        ws.addEventListener('message', () => {
          void refreshPage().catch((error) => showError(error instanceof Error ? error.message : String(error)));
        });
        ws.addEventListener('close', () => {
          setConnectionStatus(false);
          const delay = Math.min(1000 * 2 ** retryAttempt, 10000);
          retryAttempt += 1;
          window.setTimeout(connectWebSocket, delay);
        });
      }

      document.addEventListener('click', (event) => {
        const target = event.target instanceof Element ? event.target.closest('[data-action]') : null;
        if (!target) {
          return;
        }
        event.preventDefault();
        const action = target.getAttribute('data-action');
        const id = target.getAttribute('data-id') || '';
        if (!action) {
          return;
        }
        void handleAction(action, id).catch((error) => {
          showError(error instanceof Error ? error.message : String(error));
        });
      });

      document.addEventListener('keydown', (event) => {
        if (event.metaKey || event.ctrlKey || event.altKey) {
          return;
        }
        const activeTag = document.activeElement?.tagName;
        if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT') {
          return;
        }
        const keyToAction = {
          ArrowLeft: 'nav-left',
          ArrowRight: 'nav-right',
          ArrowUp: 'nav-up',
          ArrowDown: 'nav-down',
        };
        const action = keyToAction[event.key];
        if (!action) {
          return;
        }
        event.preventDefault();
        void handleAction(action, '').catch((error) => {
          showError(error instanceof Error ? error.message : String(error));
        });
      });

      const pollTypeEl = document.getElementById('pres-poll-type');
      const pollOptsEl = document.getElementById('pres-poll-options');
      const ratingLabelsEl = document.getElementById('pres-rating-labels');
      pollTypeEl.addEventListener('change', () => {
        const t = pollTypeEl.value;
        pollOptsEl.style.display = t === 'rating' ? 'none' : 'block';
        ratingLabelsEl.style.display = t === 'rating' ? 'grid' : 'none';
        if (t === 'binary') pollOptsEl.value = 'Yes\\nNo';
      });

      document.getElementById('pres-poll-form').addEventListener('submit', (event) => {
        event.preventDefault();
        const slideId = pageState?.viewState?.currentSlide?.id || pageState?.slides?.[0]?.id;
        const question = document.getElementById('pres-poll-question').value.trim();
        const type = pollTypeEl.value;
        if (!slideId || !question) return;
        const body = { slideId, question, type, status: 'open' };
        if (type === 'rating') {
          body.ratingScale = {
            min: 1,
            max: 5,
            minLabel: document.getElementById('pres-rating-min-label').value.trim() || undefined,
            maxLabel: document.getElementById('pres-rating-max-label').value.trim() || undefined,
          };
        } else {
          const labels = pollOptsEl.value.split('\\n').map((s) => s.trim()).filter(Boolean);
          body.options = labels.map((label, idx) => ({ id: 'opt-' + (idx + 1), label }));
        }
        void postJson('/api/v1/sessions/' + encodeURIComponent(sessionId) + '/polls', body)
          .then(() => {
            document.getElementById('pres-poll-question').value = '';
            return refreshInteractions();
          })
          .catch((error) => showError(error instanceof Error ? error.message : String(error)));
      });

      document.getElementById('pres-wc-form').addEventListener('submit', (event) => {
        event.preventDefault();
        const slideId = pageState?.viewState?.currentSlide?.id || pageState?.slides?.[0]?.id;
        const promptInput = document.getElementById('pres-wc-prompt');
        const prompt = promptInput.value.trim();
        if (!slideId || !prompt) return;
        void postJson('/api/v1/sessions/' + encodeURIComponent(sessionId) + '/wordclouds', { slideId, prompt })
          .then(() => {
            promptInput.value = '';
            return refreshInteractions();
          })
          .catch((error) => showError(error instanceof Error ? error.message : String(error)));
      });

      void refreshPage().catch((error) => {
        showError(error instanceof Error ? error.message : String(error));
      });
      connectWebSocket();
      pollIntervalId = window.setInterval(() => {
        void refreshPage().catch(() => undefined);
      }, 5000);
      window.addEventListener('beforeunload', () => {
        if (pollIntervalId) {
          window.clearInterval(pollIntervalId);
        }
        ws?.close();
      });
    </script>
  </body>
</html>`;
}

function renderProjectorPageShell(sessionId: string): string {
  const safeSessionId = serializeInlineJson(sessionId);
  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Agora Projector View</title>
    <style>
      :root {
        color-scheme: dark;
        --color-bg: #05070d;
        --color-surface: #0f172a;
        --color-border: #1e293b;
        --color-text: #f8fafc;
        --color-muted: #94a3b8;
        font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        min-height: 100vh;
        background: radial-gradient(circle at top, #111827 0%, #05070d 62%);
        color: var(--color-text);
        display: grid;
        place-items: center;
      }
      main {
        width: min(1200px, calc(100vw - 2rem));
        min-height: calc(100vh - 2rem);
        margin: 1rem;
        padding: 2rem;
        border-radius: 24px;
        background: rgba(15, 23, 42, 0.94);
        border: 1px solid rgba(30, 41, 59, 0.9);
        display: grid;
        place-items: center;
      }
      .projector-display,
      .projector-qa-slide,
      .projector-slide-content {
        width: 100%;
      }
      .projector-slide-content {
        min-height: 70vh;
        display: grid;
        place-items: center;
        text-align: center;
      }
      .projector-slide-content h1,
      .projector-qa-slide h2 {
        font-size: clamp(2.4rem, 6vw, 5rem);
        line-height: 1.05;
        margin: 0 0 1.5rem;
      }
      .projector-questions-list {
        margin: 0;
        padding: 0;
        list-style: none;
        display: grid;
        gap: 1rem;
      }
      .projector-question-item {
        display: grid;
        grid-template-columns: 120px 1fr;
        gap: 1rem;
        align-items: center;
        padding: 1rem 1.25rem;
        border-radius: 16px;
        border: 1px solid rgba(30, 41, 59, 0.9);
        background: rgba(5, 7, 13, 0.56);
      }
      .q-votes {
        font-size: 1.4rem;
        color: #93c5fd;
      }
      .q-text {
        font-size: clamp(1.2rem, 2.4vw, 2rem);
      }
    </style>
  </head>
  <body>
    <main>
      <div id="page-root" aria-live="polite"></div>
    </main>
    <script>
      const sessionId = ${safeSessionId};
      const root = document.getElementById('page-root');
      let ws = null;
      let retryAttempt = 0;

      function getFragmentUrl() {
        const next = new URL(window.location.href);
        next.searchParams.set('fragment', '1');
        return next.toString();
      }

      async function refreshPage() {
        const response = await fetch(getFragmentUrl());
        if (!response.ok) {
          throw new Error('Failed to refresh projector view: ' + response.status + ' ' + response.statusText);
        }
        root.innerHTML = await response.text();
      }

      function connectWebSocket() {
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const socketUrl = protocol + '//' + window.location.host + '/api/v1/sessions/' + encodeURIComponent(sessionId) + '/ws';
        ws = new WebSocket(socketUrl);
        ws.addEventListener('open', () => {
          retryAttempt = 0;
        });
        ws.addEventListener('message', () => {
          void refreshPage().catch(() => undefined);
        });
        ws.addEventListener('close', () => {
          const delay = Math.min(1000 * 2 ** retryAttempt, 10000);
          retryAttempt += 1;
          window.setTimeout(connectWebSocket, delay);
        });
      }

      void refreshPage().catch(() => undefined);
      connectWebSocket();
      window.setInterval(() => {
        void refreshPage().catch(() => undefined);
      }, 5000);
      window.addEventListener('beforeunload', () => ws?.close());
    </script>
  </body>
</html>`;
}

export function createAgoraWorkerApp(options?: AgoraWorkerAppOptions, live?: LiveSessionScope) {
  const adminSecret = options?.adminToken ?? 'agora-admin-secret-token';
  const allowedOrigins = options?.allowedOrigins ?? ['*'];
  const maxQuestions = options?.maxQuestionsPerWindow ?? 5;
  const maxReactions = options?.maxReactionsPerWindow ?? 10;
  const rateWindowMs = options?.rateWindowMs ?? 10000;

  const store = new InMemoryAgoraStore();
  const rateLimiter = new RateLimiter();
  const coordinators = new Map<string, SessionCoordinatorDO>();

  function getCoordinator(sessionId: string): SessionCoordinatorDO {
    let coord = coordinators.get(sessionId);
    if (!coord) {
      coord = new SessionCoordinatorDO(sessionId, store, allowedOrigins, (session, env) => {
        persistSessionToDO(env, session);
      });
      coordinators.set(sessionId, coord);
    }
    return coord;
  }

  function extractAdminBearerToken(request: Request): string | undefined {
    const authHeader = request.headers.get('Authorization');
    const customHeader = request.headers.get('x-admin-token');
    return authHeader?.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : customHeader?.startsWith('Bearer ')
        ? customHeader.slice(7).trim()
        : customHeader?.trim();
  }

  async function resolveAdminIdentity(
    request: Request,
    env?: WorkerEnv,
  ): Promise<{ ok: boolean; email?: string; viaAccess?: boolean }> {
    const accessTeamDomain = env?.CF_ACCESS_TEAM_DOMAIN?.trim();
    const accessAud = env?.CF_ACCESS_AUD?.trim();
    const token = extractAdminBearerToken(request);

    if (accessTeamDomain && accessAud) {
      const identity = await verifyCloudflareAccessJwt(request, {
        teamDomain: accessTeamDomain,
        aud: accessAud,
        fetchFn: options?.jwksFetch,
      });
      if (identity) {
        return {
          ok: true,
          email: identity.email || identity.commonName || 'service-token',
          viaAccess: true,
        };
      }

      // Allow CLI/automation fallback ONLY when an explicit non-default ADMIN_TOKEN is configured
      const explicitSecret = env?.ADMIN_TOKEN?.trim() || options?.adminToken?.trim();
      if (
        explicitSecret &&
        explicitSecret !== 'agora-admin-secret-token' &&
        token === explicitSecret
      ) {
        return { ok: true };
      }
      return { ok: false };
    }

    const expectedSecret = env?.ADMIN_TOKEN?.trim() || adminSecret;
    return { ok: Boolean(token && token === expectedSecret) };
  }

  async function authorizeAdmin(request: Request, env?: WorkerEnv): Promise<boolean> {
    return (await resolveAdminIdentity(request, env)).ok;
  }

  async function authorizePresenter(
    request: Request,
    env: WorkerEnv | undefined,
    sessionId: string,
    explicitToken?: string | null,
  ): Promise<boolean> {
    const token = getPresenterToken(request, explicitToken);
    const expectedToken = store.presenterTokens.get(sessionId);
    if (token && expectedToken && token === expectedToken) return true;

    return authorizeAdmin(request, env);
  }

  function getParticipantFromToken(
    request: Request,
    sessionId: string,
  ): ParticipantIdentity | null {
    const authHeader = request.headers.get('Authorization');
    const customHeader = request.headers.get('x-participant-token');
    const token = authHeader?.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : customHeader?.startsWith('Bearer ')
        ? customHeader.slice(7).trim()
        : customHeader?.trim();

    if (!token) return null;
    const participantId = store.participantTokens.get(token);
    if (!participantId) return null;

    const participant = store.participants.get(participantId);
    if (!participant || participant.sessionId !== sessionId) return null;

    return participant;
  }

  function broadcastRealtimeEvent<T>(
    sessionId: string,
    type: RealtimeEventType,
    payload: T,
    id?: string,
  ): RealtimeEvent<T> {
    const event: RealtimeEvent<T> = {
      id: id || generateSecureId('evt'),
      type,
      sessionId,
      timestamp: new Date().toISOString(),
      payload,
    };
    getCoordinator(sessionId).broadcast(event);
    return event;
  }

  function broadcastRealtimeEventToPresenters<T>(
    sessionId: string,
    type: RealtimeEventType,
    payload: T,
  ): RealtimeEvent<T> {
    const event: RealtimeEvent<T> = {
      id: generateSecureId('evt'),
      type,
      sessionId,
      timestamp: new Date().toISOString(),
      payload,
    };
    getCoordinator(sessionId).broadcastToPresenters(event);
    return event;
  }

  function buildPollResultsSummary(poll: PollDefinition): PollResultsSummary {
    const votes = store.pollVotes.get(poll.id) || new Map<string, string[]>();
    const counts: Record<string, number> = {};
    for (const opt of poll.options) {
      counts[opt.id] = 0;
    }
    for (const optIds of votes.values()) {
      const ids = Array.isArray(optIds) ? optIds : [optIds];
      for (const optId of ids) {
        if (counts[optId] !== undefined) {
          counts[optId] = (counts[optId] || 0) + 1;
        }
      }
    }
    return {
      pollId: poll.id,
      slideId: poll.slideId,
      status: poll.status,
      resultsRevealed: poll.resultsRevealed,
      totalResponses: votes.size,
      countsByOptionId: counts,
      question: poll.question,
      type: poll.type,
      options: poll.options,
      ratingScale: poll.ratingScale,
      averageRating:
        poll.type === 'rating' ? computeRatingAverage(counts, poll.options) : undefined,
    };
  }

  async function persistDeckAssets(
    env: WorkerEnv | undefined,
    presentationId: string,
    revision: string,
    entries: ZipEntry[],
    now: string,
  ): Promise<void> {
    const r2 = asR2(env);
    const db = asD1(env);
    const createdAssets: AssetManifestEntry[] = [];

    for (const entry of entries) {
      const r2Key = `presentations/${presentationId}/${revision}/deck/${entry.name}`;
      const contentType = getMimeType(entry.name);
      store.assetBlobs.set(r2Key, { bytes: entry.data, contentType });
      if (r2) {
        await r2.put(r2Key, entry.data, { httpMetadata: { contentType } });
      }

      const assetEntry: AssetManifestEntry = {
        assetId: generateSecureId('asset'),
        presentationId,
        revision,
        kind: 'deck-asset',
        r2Key,
        contentType,
        byteSize: entry.data.byteLength,
        createdAt: now,
      };
      createdAssets.push(assetEntry);

      if (db) {
        await db
          .prepare(
            `INSERT OR REPLACE INTO asset_manifests
             (asset_id, presentation_id, revision, kind, slide_id, r2_key, content_type, byte_size, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            assetEntry.assetId,
            assetEntry.presentationId,
            assetEntry.revision,
            assetEntry.kind,
            assetEntry.slideId ?? null,
            assetEntry.r2Key,
            assetEntry.contentType,
            assetEntry.byteSize,
            assetEntry.createdAt,
          )
          .run();
      }
    }

    const existingAssets = store.assets.get(presentationId) || [];
    store.assets.set(presentationId, existingAssets.concat(createdAssets));
  }

  async function readDeckAsset(
    env: WorkerEnv | undefined,
    presentationId: string,
    revision: string,
    subpath: string,
  ): Promise<{ bytes: Uint8Array; contentType: string } | null> {
    const r2Key = `presentations/${presentationId}/${revision}/deck/${subpath}`;
    const inMem = store.assetBlobs.get(r2Key);
    if (inMem) {
      return { bytes: inMem.bytes, contentType: inMem.contentType || getMimeType(subpath) };
    }
    const r2 = asR2(env);
    if (r2) {
      const obj = await r2.get(r2Key);
      if (obj) {
        const bytes = await obj.bytes();
        const contentType = obj.httpMetadata?.contentType || getMimeType(subpath);
        store.assetBlobs.set(r2Key, { bytes, contentType });
        return { bytes, contentType };
      }
    }
    return null;
  }

  function broadcastWordCloudUpdate(
    session: PresentationSession,
    prompt: WordCloudPrompt,
  ): WordCloudAggregate {
    const aggregate = buildWordCloudAggregate(prompt);
    const broadcast = isSlideRevealed(session, prompt.slideId)
      ? broadcastRealtimeEvent
      : broadcastRealtimeEventToPresenters;
    broadcast(session.id, 'wordcloud.updated', aggregate);
    return aggregate;
  }

  function buildWordCloudAggregate(wc: WordCloudPrompt): WordCloudAggregate {
    const subs = store.wordCloudSubmissions.get(wc.id) || [];
    const termCounts: Record<string, number> = {};
    for (const sub of subs) {
      termCounts[sub.term] = (termCounts[sub.term] || 0) + 1;
    }
    const terms = Object.entries(termCounts)
      .map(([term, count]) => ({ term, count }))
      .sort((a, b) => b.count - a.count || a.term.localeCompare(b.term));

    return {
      promptId: wc.id,
      slideId: wc.slideId,
      prompt: wc.prompt,
      status: wc.status,
      totalSubmissions: subs.length,
      terms,
    };
  }

  function asD1(env?: WorkerEnv): LocalD1Database | null {
    const db = env?.DB as LocalD1Database | undefined;
    return db && typeof db.prepare === 'function' ? db : null;
  }

  function asR2(env?: WorkerEnv): LocalR2Bucket | null {
    const r2 = env?.ASSETS_BUCKET as LocalR2Bucket | undefined;
    return r2 && typeof r2.put === 'function' ? r2 : null;
  }

  function asDO(env: WorkerEnv | undefined, sessionId: string): SessionState | null {
    if (live) return sessionId === live.id ? live.state : null;
    const ns = env?.SESSION_COORDINATOR as LocalDurableObjectNamespace | undefined;
    if (!ns || typeof ns.getState !== 'function' || typeof ns.idFromName !== 'function') {
      return null;
    }
    return ns.getState(ns.idFromName(sessionId));
  }

  function persistSessionToDO(
    env: WorkerEnv | undefined,
    session: PresentationSession,
    presenterToken?: string,
  ): Promise<void> | undefined {
    const doState = asDO(env, session.id);
    if (!doState) return;

    doState.storage.sql.exec(
      `INSERT OR REPLACE INTO session_state
       (session_id, presentation_id, presentation_revision, status, current_slide_id, revealed_slide_ids_json, pdf_download_unlocked, audience_url, qr_code_data_url, started_at, completed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      session.id,
      session.presentationId,
      session.presentationRevision,
      session.status,
      session.currentSlideId ?? null,
      JSON.stringify(session.revealedSlideIds),
      session.pdfDownloadUnlocked ? 1 : 0,
      session.audienceUrl ?? null,
      session.qrCodeDataUrl ?? null,
      session.startedAt ?? new Date().toISOString(),
      session.completedAt ?? null,
    );

    if (presenterToken) {
      return doState.storage.put('presenterToken', presenterToken);
    }
  }

  function persistParticipantToDO(
    env: WorkerEnv | undefined,
    participant: ParticipantIdentity,
  ): void {
    const doState = asDO(env, participant.sessionId);
    if (!doState) return;

    doState.storage.sql.exec(
      `INSERT OR REPLACE INTO participants (id, session_id, token, display_name, joined_at)
       VALUES (?, ?, ?, ?, ?)`,
      participant.id,
      participant.sessionId,
      participant.token,
      participant.displayName ?? null,
      participant.joinedAt,
    );
  }

  function persistQuestionToDO(env: WorkerEnv | undefined, question: AudienceQuestion): void {
    const doState = asDO(env, question.sessionId);
    if (!doState) return;

    doState.storage.sql.exec(
      `INSERT OR REPLACE INTO questions
       (id, session_id, slide_id, participant_id, participant_name, content, status, upvotes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      question.id,
      question.sessionId,
      question.slideId,
      question.participantId,
      question.participantName ?? null,
      question.content,
      question.status,
      question.upvotes ?? 0,
      question.createdAt,
    );
  }

  function updateQuestionStatusInDO(
    env: WorkerEnv | undefined,
    sessionId: string,
    questionId: string,
    status: 'pending' | 'answered' | 'dismissed',
  ): void {
    const doState = asDO(env, sessionId);
    if (!doState) return;

    doState.storage.sql.exec(
      'UPDATE questions SET status = ? WHERE id = ? AND session_id = ?',
      status,
      questionId,
      sessionId,
    );
  }

  function persistPollToDO(env: WorkerEnv | undefined, poll: PollDefinition): void {
    const doState = asDO(env, poll.sessionId);
    if (!doState) return;

    ensurePollSchema(doState);

    doState.storage.sql.exec(
      `INSERT OR REPLACE INTO polls (id, session_id, slide_id, question, type, options_json, rating_scale_json, status, results_revealed, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      poll.id,
      poll.sessionId,
      poll.slideId,
      poll.question,
      poll.type,
      JSON.stringify(poll.options),
      poll.ratingScale ? JSON.stringify(poll.ratingScale) : null,
      poll.status,
      poll.resultsRevealed ? 1 : 0,
      new Date().toISOString(),
    );
  }

  function persistPollVoteToDO(
    env: WorkerEnv | undefined,
    sessionId: string,
    pollId: string,
    participantId: string,
    optionIds: string[],
  ): void {
    const doState = asDO(env, sessionId);
    if (!doState) return;

    ensurePollSchema(doState);

    const optIdStr = JSON.stringify(optionIds);
    doState.storage.sql.exec(
      `INSERT OR REPLACE INTO poll_votes (poll_id, participant_id, option_id, session_id, created_at)
       VALUES (?, ?, ?, ?, ?)`,
      pollId,
      participantId,
      optIdStr,
      sessionId,
      new Date().toISOString(),
    );
  }

  function ensurePollSchema(doState: SessionState): void {
    doState.storage.sql.exec(
      `CREATE TABLE IF NOT EXISTS polls (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        slide_id TEXT NOT NULL,
        question TEXT NOT NULL,
        type TEXT NOT NULL DEFAULT 'single',
        options_json TEXT NOT NULL,
        rating_scale_json TEXT,
        status TEXT NOT NULL DEFAULT 'draft',
        results_revealed INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      )`,
    );
    const pollColumns = doState.storage.sql
      .exec<{ name?: string }>('PRAGMA table_info(polls)')
      .toArray();
    if (!pollColumns.some((col) => col.name === 'rating_scale_json')) {
      doState.storage.sql.exec('ALTER TABLE polls ADD COLUMN rating_scale_json TEXT');
    }
    doState.storage.sql.exec(
      'CREATE INDEX IF NOT EXISTS idx_polls_session_slide ON polls (session_id, slide_id)',
    );
    doState.storage.sql.exec(
      `CREATE TABLE IF NOT EXISTS poll_votes (
        poll_id TEXT NOT NULL,
        participant_id TEXT NOT NULL,
        option_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (poll_id, participant_id)
      )`,
    );
    doState.storage.sql.exec(
      'CREATE INDEX IF NOT EXISTS idx_poll_votes_poll ON poll_votes (poll_id)',
    );
  }

  function ensureWordCloudSchema(doState: SessionState): void {
    doState.storage.sql.exec(
      `CREATE TABLE IF NOT EXISTS wordcloud_prompts (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        slide_id TEXT NOT NULL,
        prompt TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open',
        created_at TEXT NOT NULL
      )`,
    );
    doState.storage.sql.exec(
      'CREATE INDEX IF NOT EXISTS idx_wordcloud_prompts_session_slide ON wordcloud_prompts (session_id, slide_id)',
    );
    doState.storage.sql.exec(
      `CREATE TABLE IF NOT EXISTS wordcloud_submissions (
        id TEXT PRIMARY KEY,
        prompt_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        slide_id TEXT NOT NULL,
        participant_id TEXT NOT NULL,
        raw_term TEXT NOT NULL,
        normalized_term TEXT NOT NULL,
        created_at TEXT NOT NULL
      )`,
    );
    doState.storage.sql.exec(
      'CREATE INDEX IF NOT EXISTS idx_wordclouds_prompt ON wordcloud_submissions (prompt_id)',
    );
  }

  function persistWordCloudPromptToDO(env: WorkerEnv | undefined, prompt: WordCloudPrompt): void {
    const doState = asDO(env, prompt.sessionId);
    if (!doState) return;
    ensureWordCloudSchema(doState);
    doState.storage.sql.exec(
      `INSERT OR REPLACE INTO wordcloud_prompts (id, session_id, slide_id, prompt, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      prompt.id,
      prompt.sessionId,
      prompt.slideId,
      prompt.prompt,
      prompt.status,
      new Date().toISOString(),
    );
  }

  function persistWordCloudSubmissionToDO(
    env: WorkerEnv | undefined,
    sessionId: string,
    promptId: string,
    slideId: string,
    participantId: string,
    rawTerm: string,
    normalizedTerm: string,
  ): void {
    const doState = asDO(env, sessionId);
    if (!doState) return;
    ensureWordCloudSchema(doState);
    doState.storage.sql.exec(
      `INSERT INTO wordcloud_submissions (id, prompt_id, session_id, slide_id, participant_id, raw_term, normalized_term, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      generateSecureId('wcs'),
      promptId,
      sessionId,
      slideId,
      participantId,
      rawTerm,
      normalizedTerm,
      new Date().toISOString(),
    );
  }

  function clearWordCloudSubmissionsInDO(
    env: WorkerEnv | undefined,
    sessionId: string,
    promptId: string,
  ): void {
    const doState = asDO(env, sessionId);
    if (!doState) return;
    ensureWordCloudSchema(doState);
    doState.storage.sql.exec(
      'DELETE FROM wordcloud_submissions WHERE prompt_id = ? AND session_id = ?',
      promptId,
      sessionId,
    );
  }

  async function hydrateSessionFromDO(
    env: WorkerEnv | undefined,
    sessionId: string,
  ): Promise<PresentationSession | null> {
    const inMem = store.sessions.get(sessionId);
    if (inMem) return inMem;

    const doState = asDO(env, sessionId);
    if (!doState) return null;

    const rows = doState.storage.sql
      .exec<Record<string, unknown>>('SELECT * FROM session_state WHERE session_id = ?', sessionId)
      .toArray();
    const row = rows[0];
    if (!row) return null;

    const pRows = doState.storage.sql
      .exec<Record<string, unknown>>('SELECT * FROM participants WHERE session_id = ?', sessionId)
      .toArray();

    for (const p of pRows) {
      const part: ParticipantIdentity = {
        id: String(p.id),
        sessionId: String(p.session_id),
        token: String(p.token),
        displayName: p.display_name ? String(p.display_name) : undefined,
        joinedAt: String(p.joined_at),
      };
      store.participants.set(part.id, part);
      store.participantTokens.set(part.token, part.id);
    }

    const savedPresenterToken = await doState.storage.get<string>('presenterToken');
    if (savedPresenterToken) {
      store.presenterTokens.set(sessionId, savedPresenterToken);
    }

    // Hydrate questions from Durable Object embedded SQLite (SPEC-006)
    const qRows = doState.storage.sql
      .exec<Record<string, unknown>>(
        'SELECT * FROM questions WHERE session_id = ? ORDER BY created_at ASC',
        sessionId,
      )
      .toArray();

    const loadedQuestions: AudienceQuestion[] = qRows.map((q) => ({
      id: String(q.id),
      sessionId: String(q.session_id),
      slideId: String(q.slide_id),
      participantId: String(q.participant_id),
      participantName: q.participant_name ? String(q.participant_name) : undefined,
      content: String(q.content),
      status: (q.status as 'pending' | 'answered' | 'dismissed') || 'pending',
      upvotes: Number(q.upvotes || 0),
      upvotedByParticipantIds: [],
      createdAt: String(q.created_at),
    }));
    store.questions.set(sessionId, loadedQuestions);

    // Hydrate question upvotes
    const upRows = doState.storage.sql
      .exec<Record<string, unknown>>(
        'SELECT question_id, participant_id FROM question_upvotes WHERE session_id = ?',
        sessionId,
      )
      .toArray();

    for (const up of upRows) {
      const qId = String(up.question_id);
      const pId = String(up.participant_id);
      let set = store.questionUpvotes.get(qId);
      if (!set) {
        set = new Set();
        store.questionUpvotes.set(qId, set);
      }
      set.add(pId);

      const targetQ = loadedQuestions.find((item) => item.id === qId);
      if (targetQ) {
        if (!targetQ.upvotedByParticipantIds) {
          targetQ.upvotedByParticipantIds = [];
        }
        if (!targetQ.upvotedByParticipantIds.includes(pId)) {
          targetQ.upvotedByParticipantIds.push(pId);
        }
      }
    }

    // Hydrate polls from Durable Object embedded SQLite (SPEC-010)
    ensurePollSchema(doState);
    const pollRows = doState.storage.sql
      .exec<Record<string, unknown>>(
        'SELECT * FROM polls WHERE session_id = ? ORDER BY created_at ASC',
        sessionId,
      )
      .toArray();

    const loadedPolls: PollDefinition[] = pollRows.map((pr) => ({
      id: String(pr.id),
      sessionId: String(pr.session_id),
      slideId: String(pr.slide_id),
      question: String(pr.question),
      type: (pr.type as PollType) || 'single',
      options: JSON.parse(String(pr.options_json || '[]')) as PollOption[],
      ratingScale: pr.rating_scale_json
        ? (JSON.parse(String(pr.rating_scale_json)) as RatingScaleConfig)
        : undefined,
      status: (pr.status as PollStatus) || 'draft',
      resultsRevealed: Boolean(pr.results_revealed),
    }));
    store.polls.set(sessionId, loadedPolls);

    // Hydrate poll votes
    const voteRows = doState.storage.sql
      .exec<Record<string, unknown>>(
        'SELECT poll_id, participant_id, option_id FROM poll_votes WHERE session_id = ?',
        sessionId,
      )
      .toArray();

    for (const vr of voteRows) {
      const pId = String(vr.poll_id);
      const partId = String(vr.participant_id);
      const rawOptId = String(vr.option_id);
      let optIds: string[];
      try {
        const parsed: unknown = JSON.parse(rawOptId);
        optIds =
          Array.isArray(parsed) && parsed.every((id) => typeof id === 'string')
            ? parsed
            : [rawOptId];
      } catch {
        optIds = rawOptId.includes(',') ? rawOptId.split(',') : [rawOptId];
      }
      let voteMap = store.pollVotes.get(pId);
      if (!voteMap) {
        voteMap = new Map();
        store.pollVotes.set(pId, voteMap);
      }
      voteMap.set(partId, optIds);
    }

    // Hydrate word clouds from Durable Object embedded SQLite (SPEC-021)
    ensureWordCloudSchema(doState);
    const wcPromptRows = doState.storage.sql
      .exec<Record<string, unknown>>(
        'SELECT * FROM wordcloud_prompts WHERE session_id = ? ORDER BY created_at ASC',
        sessionId,
      )
      .toArray();

    const loadedWordClouds: WordCloudPrompt[] = wcPromptRows.map((wc) => ({
      id: String(wc.id),
      sessionId: String(wc.session_id),
      slideId: String(wc.slide_id),
      prompt: String(wc.prompt),
      status: (wc.status as WordCloudStatus) || 'open',
    }));
    store.wordClouds.set(sessionId, loadedWordClouds);

    for (const wc of loadedWordClouds) {
      store.wordCloudSubmissions.set(wc.id, []);
    }

    const wcSubRows = doState.storage.sql
      .exec<Record<string, unknown>>(
        'SELECT prompt_id, participant_id, normalized_term FROM wordcloud_submissions WHERE session_id = ? ORDER BY created_at ASC',
        sessionId,
      )
      .toArray();
    for (const sub of wcSubRows) {
      const promptId = String(sub.prompt_id);
      const list = store.wordCloudSubmissions.get(promptId) || [];
      list.push({
        participantId: String(sub.participant_id),
        term: String(sub.normalized_term),
      });
      store.wordCloudSubmissions.set(promptId, list);
    }

    const status = (row.status as PresentationSession['status']) || 'live';
    const rawAudienceUrl = row.audience_url ? String(row.audience_url) : undefined;
    const audienceUrl = rawAudienceUrl
      ? rawAudienceUrl.replace(/\/sessions\/([^/?#]+)$/, '/audience/$1')
      : undefined;
    let qrCodeDataUrl = row.qr_code_data_url ? String(row.qr_code_data_url) : undefined;
    if (
      audienceUrl &&
      (!qrCodeDataUrl || qrCodeDataUrl.includes('Agora%20QR') || qrCodeDataUrl.includes('Agora QR'))
    ) {
      qrCodeDataUrl = await QRCode.toString(audienceUrl, {
        type: 'svg',
        margin: 2,
        width: 180,
        color: { dark: '#0f172a', light: '#ffffff' },
      }).then((svg) => `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`);
    }
    const session: PresentationSession = {
      id: String(row.session_id),
      presentationId: String(row.presentation_id),
      presentationRevision: String(row.presentation_revision),
      status,
      currentSlideId: row.current_slide_id ? String(row.current_slide_id) : null,
      revealedSlideIds: JSON.parse(String(row.revealed_slide_ids_json || '[]')) as string[],
      pdfDownloadUnlocked: Boolean(row.pdf_download_unlocked),
      audienceUrl,
      qrCodeDataUrl,
      connectedParticipants: pRows.length,
      startedAt: status === 'scheduled' ? undefined : String(row.started_at),
      completedAt: row.completed_at ? String(row.completed_at) : undefined,
    };

    store.sessions.set(sessionId, session);
    await hydratePresentationFromD1(env, session.presentationId);
    return session;
  }

  function validatePresentationPayload(
    body: Partial<Presentation>,
    isCreate: boolean,
  ): string | null {
    if (body.title !== undefined) {
      if (typeof body.title !== 'string' || sanitizeText(body.title).length === 0) {
        return 'Invalid presentation payload: title must be a non-empty string';
      }
    } else if (isCreate && Object.keys(body).length === 0) {
      // Allow default fallback only when caller omits title on minimal create, unless explicitly invalid
    }
    if (body.status !== undefined && body.status !== 'draft' && body.status !== 'published') {
      return "Invalid presentation payload: status must be 'draft' or 'published'";
    }
    if (body.slides !== undefined) {
      if (!Array.isArray(body.slides)) {
        return 'Invalid presentation payload: slides must be an array';
      }
      for (const s of body.slides) {
        if (
          !s ||
          typeof s.id !== 'string' ||
          !s.id.trim() ||
          typeof s.title !== 'string' ||
          typeof s.horizontalIndex !== 'number' ||
          typeof s.verticalIndex !== 'number' ||
          typeof s.order !== 'number'
        ) {
          return 'Invalid slide metadata in slides array';
        }
      }
    }
    return null;
  }

  function computeRevisionStatus(
    presentation: Presentation,
    allAssets: AssetManifestEntry[],
  ): PresentationRevisionStatus {
    const currentAssets = allAssets.filter((a) => a.revision === presentation.revision);
    const staleAssets = allAssets.filter((a) => a.revision !== presentation.revision);
    const hash =
      presentation.revisionHash ||
      computePresentationRevisionHash({
        title: presentation.title,
        description: presentation.description,
        eventName: presentation.eventName,
        endingSlideId: presentation.endingSlideId,
        branding: presentation.branding,
        slides: presentation.slides || [],
      });

    return {
      presentationId: presentation.id,
      revision: presentation.revision,
      revisionHash: hash,
      assetCount: currentAssets.length,
      staleAssetCount: staleAssets.length,
      isCurrent: staleAssets.length === 0,
    };
  }

  async function persistPresentationToD1(
    env: WorkerEnv | undefined,
    presentation: Presentation,
    slides: SlideMetadata[],
  ): Promise<void> {
    const db = asD1(env);
    if (!db) return;

    await db
      .prepare(
        `INSERT INTO presentations
         (id, title, description, event_name, revision, revision_hash, status, ending_slide_id, branding_json, github_repo_url, github_branch, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title, description = excluded.description, event_name = excluded.event_name,
           revision = excluded.revision, revision_hash = excluded.revision_hash, status = excluded.status,
           ending_slide_id = excluded.ending_slide_id, branding_json = excluded.branding_json,
           github_repo_url = excluded.github_repo_url, github_branch = excluded.github_branch,
           updated_at = excluded.updated_at`,
      )
      .bind(
        presentation.id,
        presentation.title,
        presentation.description ?? null,
        presentation.eventName ?? null,
        presentation.revision,
        presentation.revisionHash ?? '',
        presentation.status,
        presentation.endingSlideId,
        JSON.stringify(presentation.branding || { colors: {} }),
        presentation.githubRepoUrl ?? null,
        presentation.githubBranch ?? null,
        presentation.createdAt || new Date().toISOString(),
        presentation.updatedAt || new Date().toISOString(),
      )
      .run();

    await db.prepare('DELETE FROM slides WHERE presentation_id = ?').bind(presentation.id).run();
    if (slides.length > 0) {
      await db.batch(
        slides.map((s) =>
          db
            .prepare(
              `INSERT INTO slides (id, presentation_id, title, horizontal_index, vertical_index, slide_order, is_qa_slide)
               VALUES (?, ?, ?, ?, ?, ?, ?)`,
            )
            .bind(
              s.id,
              presentation.id,
              s.title,
              s.horizontalIndex,
              s.verticalIndex,
              s.order,
              s.isQaSlide ? 1 : 0,
            ),
        ),
      );
    }
  }

  async function persistNavigationRuleToD1(
    env: WorkerEnv | undefined,
    rule: NavigationRule,
  ): Promise<void> {
    const db = asD1(env);
    if (!db) return;

    await db
      .prepare(
        `INSERT OR REPLACE INTO navigation_rules
         (id, presentation_id, source_slide_id, poll_id, option_id, min_vote_threshold,
          min_percentage_threshold, target_slide_id, target_horizontal_index, target_vertical_index)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        rule.id,
        rule.presentationId,
        rule.sourceSlideId,
        rule.pollId,
        rule.optionId,
        rule.minVoteThreshold,
        rule.minPercentageThreshold ?? null,
        rule.targetSlideId,
        rule.targetHorizontalIndex,
        rule.targetVerticalIndex,
      )
      .run();
  }

  function validateNavigationRule(
    rule: Omit<NavigationRule, 'id' | 'presentationId'>,
    presentation: Presentation,
  ): string | null {
    const requiredFields: Array<[string, string]> = [
      ['sourceSlideId', rule.sourceSlideId],
      ['pollId', rule.pollId],
      ['optionId', rule.optionId],
      ['targetSlideId', rule.targetSlideId],
    ];
    if (requiredFields.some(([, value]) => typeof value !== 'string' || !sanitizeText(value))) {
      return 'sourceSlideId, pollId, optionId, and targetSlideId are required';
    }
    if (!Number.isInteger(rule.minVoteThreshold) || rule.minVoteThreshold < 1) {
      return 'minVoteThreshold must be a positive integer';
    }
    if (
      rule.minPercentageThreshold !== undefined &&
      (!Number.isFinite(rule.minPercentageThreshold) ||
        rule.minPercentageThreshold < 0 ||
        rule.minPercentageThreshold > 100)
    ) {
      return 'minPercentageThreshold must be between 0 and 100';
    }

    const sourceSlide = presentation.slides?.find((slide) => slide.id === rule.sourceSlideId);
    const targetSlide = presentation.slides?.find((slide) => slide.id === rule.targetSlideId);
    if (!sourceSlide || !targetSlide) {
      return 'sourceSlideId and targetSlideId must reference slides in this presentation';
    }
    if (
      rule.targetHorizontalIndex !== targetSlide.horizontalIndex ||
      rule.targetVerticalIndex !== targetSlide.verticalIndex
    ) {
      return 'target coordinates must match the destination slide';
    }
    return null;
  }

  async function hydratePresentationFromD1(
    env: WorkerEnv | undefined,
    id: string,
  ): Promise<Presentation | null> {
    const inMem = store.presentations.get(id);
    const db = asD1(env);
    if (!db) return inMem ?? null;

    const row = await db
      .prepare('SELECT * FROM presentations WHERE id = ?')
      .bind(id)
      .first<Record<string, unknown>>();
    if (!row) return null;
    const slug = typeof row.slug === 'string' ? row.slug : undefined;
    if (inMem && inMem.revision === row.revision) {
      inMem.slug = slug;
      return inMem;
    }

    const slideRows = await db
      .prepare('SELECT * FROM slides WHERE presentation_id = ? ORDER BY slide_order ASC')
      .bind(id)
      .all<Record<string, unknown>>();

    const slides: SlideMetadata[] = slideRows.results.map((r) => ({
      id: String(r.id),
      presentationId: String(r.presentation_id),
      title: String(r.title),
      horizontalIndex: Number(r.horizontal_index),
      verticalIndex: Number(r.vertical_index),
      order: Number(r.slide_order),
      isQaSlide: Boolean(r.is_qa_slide),
    }));

    const branding = JSON.parse(
      String(row.branding_json || '{"colors":{}}'),
    ) as PresentationBranding;
    const presentation: Presentation = {
      id: String(row.id),
      slug,
      title: String(row.title),
      description: row.description ? String(row.description) : undefined,
      eventName: row.event_name ? String(row.event_name) : undefined,
      revision: String(row.revision),
      revisionHash: row.revision_hash ? String(row.revision_hash) : undefined,
      status: (row.status as Presentation['status']) || 'draft',
      endingSlideId: String(row.ending_slide_id),
      branding,
      slides,
      githubRepoUrl: row.github_repo_url ? String(row.github_repo_url) : undefined,
      githubBranch: row.github_branch ? String(row.github_branch) : undefined,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };

    const assetRows = await db
      .prepare('SELECT * FROM asset_manifests WHERE presentation_id = ?')
      .bind(id)
      .all<Record<string, unknown>>();
    const assets: AssetManifestEntry[] = assetRows.results.map((a) => ({
      assetId: String(a.asset_id),
      presentationId: String(a.presentation_id),
      revision: String(a.revision),
      kind: a.kind as AssetManifestEntry['kind'],
      slideId: a.slide_id ? String(a.slide_id) : undefined,
      r2Key: String(a.r2_key),
      contentType: String(a.content_type),
      byteSize: Number(a.byte_size),
      createdAt: String(a.created_at),
    }));

    store.presentations.set(id, presentation);
    store.slides.set(id, slides);
    store.assets.set(id, assets);
    const ruleRows = await db
      .prepare('SELECT * FROM navigation_rules WHERE presentation_id = ? ORDER BY id ASC')
      .bind(id)
      .all<Record<string, unknown>>();
    store.navigationRules.set(
      id,
      ruleRows.results.map((rule) => ({
        id: String(rule.id),
        presentationId: String(rule.presentation_id),
        sourceSlideId: String(rule.source_slide_id),
        pollId: String(rule.poll_id),
        optionId: String(rule.option_id),
        minVoteThreshold: Number(rule.min_vote_threshold),
        minPercentageThreshold:
          rule.min_percentage_threshold === null || rule.min_percentage_threshold === undefined
            ? undefined
            : Number(rule.min_percentage_threshold),
        targetSlideId: String(rule.target_slide_id),
        targetHorizontalIndex: Number(rule.target_horizontal_index),
        targetVerticalIndex: Number(rule.target_vertical_index),
      })),
    );
    return presentation;
  }

  async function hasUploadedDeck(
    env: WorkerEnv | undefined,
    memStore: typeof store,
    presentationId: string,
    revision: string,
  ): Promise<boolean> {
    const r2Key = `presentations/${presentationId}/${revision}/deck/index.html`;
    if (memStore.assetBlobs.has(r2Key)) return true;
    const inMemAssets = memStore.assets.get(presentationId);
    if (inMemAssets?.some((a) => a.kind === 'deck-asset' && a.r2Key.endsWith('/index.html'))) {
      return true;
    }
    const db = asD1(env);
    if (db) {
      const row = await db
        .prepare(
          `SELECT 1 FROM asset_manifests WHERE presentation_id = ? AND revision = ? AND r2_key LIKE '%/deck/index.html' LIMIT 1`,
        )
        .bind(presentationId, revision)
        .first();
      if (row) return true;
    }
    const r2 = asR2(env);
    if (r2) {
      const obj = await r2.get(r2Key);
      if (obj) return true;
    }
    return false;
  }

  async function purgeStaleAssets(
    env: WorkerEnv | undefined,
    presentationId: string,
    newRevision: string,
  ): Promise<void> {
    const existingAssets = store.assets.get(presentationId) || [];
    const staleAssets = existingAssets.filter((a) => a.revision !== newRevision);
    const validAssets = existingAssets.filter((a) => a.revision === newRevision);
    store.assets.set(presentationId, validAssets);

    const r2 = asR2(env);
    for (const stale of staleAssets) {
      store.assetBlobs.delete(stale.r2Key);
      if (r2) {
        await r2.delete(stale.r2Key);
      }
    }

    const db = asD1(env);
    if (db) {
      await db
        .prepare('DELETE FROM asset_manifests WHERE presentation_id = ? AND revision != ?')
        .bind(presentationId, newRevision)
        .run();
    }
  }

  function trimOriginTrailingSlashes(raw: string | undefined): string {
    let out = (raw || '').trim();
    while (out.endsWith('/')) {
      out = out.slice(0, -1);
    }
    return out;
  }

  function parseHostname(originStr: string): string {
    if (!originStr) return '';
    try {
      return new URL(originStr).hostname.toLowerCase();
    } catch {
      return '';
    }
  }

  async function handleRequest(request: Request, env?: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method.toUpperCase();
    const publicOrigin = trimOriginTrailingSlashes(env?.PUBLIC_ORIGIN);
    const adminOrigin = trimOriginTrailingSlashes(env?.ADMIN_ORIGIN);
    const publicHostname = parseHostname(publicOrigin);
    const adminHostname = parseHostname(adminOrigin);
    const reqHostname = url.hostname.toLowerCase();

    // CORS preflight
    if (method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
          'Access-Control-Allow-Headers':
            'Content-Type, Authorization, x-admin-token, x-presenter-token, x-participant-token, x-confirm-destroy, Cf-Access-Jwt-Assertion, CF-Access-Client-Id, CF-Access-Client-Secret',
        },
      });
    }

    // Split-subdomain routing (e.g. agora-room.dev -> public, admin.agora-room.dev -> Cloudflare Access Admin UI)
    if (publicHostname && adminHostname && publicHostname !== adminHostname) {
      if (reqHostname === publicHostname && (path === '/admin' || path.startsWith('/admin/'))) {
        return Response.redirect(`${adminOrigin}${path}${url.search}`, 302);
      }
      if (reqHostname === adminHostname && method === 'GET' && path === '/') {
        return Response.redirect(`${adminOrigin}/admin`, 302);
      }
    }

    // OpenAPI 3.1.0 Specification & Interactive Documentation
    if (method === 'GET' && path === '/api/v1/openapi.json') {
      return jsonResponse(AGORA_OPENAPI_SPEC);
    }
    if (method === 'GET' && path === '/api/v1/docs') {
      return new Response(renderOpenApiDocsHtml(), {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }

    const presenterPageMatch = path.match(/^\/presenter\/([^/]+)$/);
    if (method === 'GET' && presenterPageMatch) {
      const sessionId = presenterPageMatch[1]!;
      const session = await hydrateSessionFromDO(env, sessionId);
      if (!session) {
        return errorResponse('Session not found', 404);
      }

      const presenterToken = url.searchParams.get('token');
      if (!(await authorizePresenter(request, env, sessionId, presenterToken))) {
        return errorResponse('Unauthorized: Presenter authentication required', 403);
      }

      const presentation = await hydratePresentationFromD1(env, session.presentationId);
      if (!presentation) {
        return errorResponse('Presentation not found', 404);
      }

      const payload = buildPresenterPagePayload(store, session, presentation);
      if (url.searchParams.get('fragment') === '1') {
        return htmlResponse(renderPresenterPageFragment(payload));
      }

      return htmlResponse(renderPresenterPageShell(sessionId));
    }

    const projectorPageMatch = path.match(/^\/projector\/([^/]+)$/);
    if (method === 'GET' && projectorPageMatch) {
      const sessionId = projectorPageMatch[1]!;
      const session = await hydrateSessionFromDO(env, sessionId);
      if (!session) {
        return errorResponse('Session not found', 404);
      }

      const presentation = await hydratePresentationFromD1(env, session.presentationId);
      if (!presentation) {
        return errorResponse('Presentation not found', 404);
      }

      const payload = buildProjectorPagePayload(store, session, presentation);
      if (url.searchParams.get('fragment') === '1') {
        return htmlResponse(renderProjectorPageFragment(payload));
      }

      const hasDeck = await hasUploadedDeck(env, store, presentation.id, presentation.revision);
      if (hasDeck) {
        return htmlResponse(renderProjectorDeckPageShell(session, presentation));
      }

      return htmlResponse(renderProjectorPageShell(sessionId));
    }

    // GET / - Unified landing & audience join page
    if (method === 'GET' && path === '/') {
      const local = reqHostname === 'localhost' || reqHostname === '127.0.0.1';
      const loginHref = adminHostname
        ? `${adminOrigin}/admin`
        : local
          ? '/admin'
          : 'https://admin.agora-room.dev/admin';
      return htmlResponse(renderLandingPageShell(loginHref));
    }

    // GET /admin - Admin presentation management dashboard
    if (method === 'GET' && path === '/admin') {
      if (env?.CF_ACCESS_TEAM_DOMAIN?.trim() && env?.CF_ACCESS_AUD?.trim()) {
        const adminAuth = await resolveAdminIdentity(request, env);
        if (!adminAuth.ok) {
          return errorResponse('Unauthorized: Cloudflare Access authentication required', 401);
        }
        const teamDomain = normalizeTeamDomain(env.CF_ACCESS_TEAM_DOMAIN);
        return htmlResponse(
          renderAdminPageShell({
            accessEmail: adminAuth.email,
            accessLogoutUrl: `https://${teamDomain}/cdn-cgi/access/logout`,
            publicOrigin: publicOrigin || undefined,
          }),
        );
      }

      const isLocalDevHost =
        (url.hostname === '127.0.0.1' || url.hostname === 'localhost') &&
        adminSecret === 'agora-admin-secret-token';
      return htmlResponse(
        renderAdminPageShell({
          localDevToken: isLocalDevHost ? adminSecret : undefined,
          publicOrigin: publicOrigin || undefined,
        }),
      );
    }

    // GET /admin/editor/:presentationId - Built-in 2D Reveal.js Studio
    const editorPageMatch = path.match(/^\/admin\/editor\/([^/]+)$/);
    if (method === 'GET' && editorPageMatch) {
      let accessEmail: string | undefined;
      if (env?.CF_ACCESS_TEAM_DOMAIN?.trim() && env?.CF_ACCESS_AUD?.trim()) {
        const adminAuth = await resolveAdminIdentity(request, env);
        if (!adminAuth.ok) {
          return errorResponse('Unauthorized: Cloudflare Access authentication required', 401);
        }
        accessEmail = adminAuth.email;
      }

      const presentationId = editorPageMatch[1]!;
      const presentation = await hydratePresentationFromD1(env, presentationId);
      if (!presentation) {
        return errorResponse('Presentation not found', 404);
      }
      const isLocalDevHost =
        !accessEmail &&
        (url.hostname === '127.0.0.1' || url.hostname === 'localhost') &&
        adminSecret === 'agora-admin-secret-token';
      return htmlResponse(
        renderDeckEditorPageShell(presentation, {
          accessEmail,
          localDevToken: isLocalDevHost ? adminSecret : undefined,
          publicOrigin: publicOrigin || undefined,
        }),
      );
    }

    // GET /audience/:sessionId - Mobile audience companion page
    const audiencePageMatch = path.match(/^\/audience\/([^/]+)$/);
    if (method === 'GET' && audiencePageMatch) {
      const sessionId = audiencePageMatch[1]!;
      const session = await hydrateSessionFromDO(env, sessionId);
      if (!session) {
        return htmlResponse(renderAudienceSessionNotFoundPage(), 404);
      }
      return htmlResponse(renderAudiencePageShell(sessionId));
    }

    // GET /assets/agora-reveal-plugin.js - RevealAudience browser runtime
    if (method === 'GET' && path === '/assets/agora-reveal-plugin.js') {
      return new Response(renderAgoraRevealPluginJs(), {
        status: 200,
        headers: {
          'Content-Type': 'application/javascript; charset=utf-8',
          'Cache-Control': 'public, max-age=3600',
        },
      });
    }

    // GET /deck/:presentationId/* - Serve Reveal.js presentation assets with plugin injection
    const deckMatch = path.match(/^\/deck\/([^/]+)(?:\/(.*))?$/);
    const slugDeckMatch = path.match(/^\/p\/([a-z0-9-]+)(?:\/(.*))?$/);
    if (method === 'GET' && (deckMatch || slugDeckMatch)) {
      let presentationId = deckMatch?.[1];
      if (slugDeckMatch) {
        const slug = slugDeckMatch[1]!;
        const db = asD1(env);
        presentationId = db
          ? ((await db
              .prepare('SELECT id FROM presentations WHERE slug = ?')
              .bind(slug)
              .first<string>('id')) ?? undefined)
          : Array.from(store.presentations.values()).find(
              (presentation) => presentation.slug === slug,
            )?.id;
        if (presentationId && !slugDeckMatch[2]) {
          return Response.redirect(new URL(`/p/${slug}/index.html${url.search}`, url), 302);
        }
      }
      if (!presentationId) return errorResponse('Presentation not found', 404);
      const rawSubpath = (deckMatch?.[2] || slugDeckMatch?.[2] || '').trim();
      const subpath = rawSubpath === '' || rawSubpath === '/' ? 'index.html' : rawSubpath;

      const presentation = await hydratePresentationFromD1(env, presentationId);
      if (!presentation) {
        return errorResponse('Presentation not found', 404);
      }

      const found = await readDeckAsset(env, presentationId, presentation.revision, subpath);
      if (!found) {
        return errorResponse('Deck asset not found', 404);
      }
      const { bytes, contentType } = found;

      if (subpath === 'index.html' || subpath.endsWith('.html')) {
        const rawHtml = new TextDecoder('utf-8').decode(bytes);
        const injectedHtml = injectAgoraRevealPlugin(rawHtml);
        return new Response(injectedHtml, {
          status: 200,
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'X-Content-Type-Options': 'nosniff',
            'X-Frame-Options': 'SAMEORIGIN',
            'Referrer-Policy': 'strict-origin-when-cross-origin',
          },
        });
      }

      return new Response(bytes.buffer as ArrayBuffer, {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'public, max-age=86400',
        },
      });
    }

    // 0. GET /api/v1/presentations (List all presentations)
    if (method === 'GET' && path === '/api/v1/presentations') {
      const db = asD1(env);
      if (db) {
        const rows = await db
          .prepare('SELECT id FROM presentations ORDER BY created_at DESC')
          .all<{ id: string }>();
        for (const row of rows.results) {
          await hydratePresentationFromD1(env, row.id);
        }
      }
      return jsonResponse(Array.from(store.presentations.values()));
    }

    // 1. POST /api/v1/presentations (Admin)
    if (method === 'POST' && path === '/api/v1/presentations') {
      if (!(await authorizeAdmin(request, env))) {
        return errorResponse('Unauthorized: Admin authentication required', 401);
      }

      const rawBody = await request.json().catch(() => null);
      if (rawBody === null || typeof rawBody !== 'object') {
        return errorResponse('Invalid JSON request body', 400);
      }
      const body = rawBody as Partial<Presentation>;
      const validationErr = validatePresentationPayload(body, true);
      if (validationErr) {
        return errorResponse(validationErr, 400);
      }

      const id = body.id || generateSecureId('pres');
      const slides: SlideMetadata[] = (body.slides || []).map((s) => ({
        ...s,
        presentationId: id,
        title: sanitizeText(s.title),
      }));
      const branding: PresentationBranding = {
        colors: { ...(body.branding?.colors ?? {}) },
        logoAssetId: body.branding?.logoAssetId,
      };
      const title = sanitizeText(body.title || 'Untitled Presentation');
      const description = body.description ? sanitizeText(body.description) : undefined;
      const eventName = body.eventName ? sanitizeText(body.eventName) : undefined;
      const endingSlideId = body.endingSlideId || 'slide-ending';
      const now = new Date().toISOString();

      const presentation: Presentation = {
        id,
        title,
        description,
        eventName,
        revision: 'rev-1',
        revisionHash: computePresentationRevisionHash({
          title,
          description,
          eventName,
          endingSlideId,
          branding,
          slides,
        }),
        status: body.status || 'draft',
        endingSlideId,
        branding,
        slides,
        createdAt: now,
        updatedAt: now,
      };

      store.presentations.set(id, presentation);
      store.slides.set(id, slides);
      store.assets.set(id, []);
      await persistPresentationToD1(env, presentation, slides);
      return jsonResponse(presentation, 201);
    }

    // 1b. POST /api/v1/presentations/upload (Admin - Ingest Reveal.js ZIP or HTML Deck)
    if (method === 'POST' && path === '/api/v1/presentations/upload') {
      if (!(await authorizeAdmin(request, env))) {
        return errorResponse('Unauthorized: Admin authentication required', 401);
      }

      const contentTypeHeader = request.headers.get('content-type') || '';
      let fileBytes: Uint8Array | null = null;
      let uploadFileName = 'deck.zip';
      let titleOverride: string | undefined = url.searchParams.get('title') || undefined;
      let descriptionOverride: string | undefined =
        url.searchParams.get('description') || undefined;
      let eventNameOverride: string | undefined = url.searchParams.get('eventName') || undefined;

      if (contentTypeHeader.includes('multipart/form-data')) {
        const formData = await request.formData().catch(() => null);
        if (!formData) {
          return errorResponse('Invalid multipart form data', 400);
        }
        const file = formData.get('file');
        if (!file || typeof file === 'string') {
          return errorResponse('Missing file in upload payload', 400);
        }
        const formFile = file as File;
        uploadFileName = formFile.name || uploadFileName;
        fileBytes = new Uint8Array(await formFile.arrayBuffer());
        titleOverride = (formData.get('title') as string) || titleOverride;
        descriptionOverride = (formData.get('description') as string) || descriptionOverride;
        eventNameOverride = (formData.get('eventName') as string) || eventNameOverride;
      } else if (contentTypeHeader.includes('application/json')) {
        const body = (await request.json().catch(() => null)) as {
          html?: string;
          base64?: string;
          title?: string;
          description?: string;
          eventName?: string;
        } | null;
        if (!body) return errorResponse('Invalid JSON payload', 400);
        titleOverride = body.title || titleOverride;
        descriptionOverride = body.description || descriptionOverride;
        eventNameOverride = body.eventName || eventNameOverride;
        if (body.html) {
          fileBytes = new TextEncoder().encode(body.html);
          uploadFileName = 'index.html';
        } else if (body.base64) {
          fileBytes = Uint8Array.from(atob(body.base64), (c) => c.codePointAt(0) ?? 0);
        } else {
          return errorResponse('JSON payload must contain html or base64', 400);
        }
      } else {
        const arrayBuf = await request.arrayBuffer().catch(() => null);
        if (!arrayBuf || arrayBuf.byteLength === 0) {
          return errorResponse('Empty request body', 400);
        }
        fileBytes = new Uint8Array(arrayBuf);
        if (contentTypeHeader.includes('text/html')) {
          uploadFileName = 'index.html';
        }
      }

      if (!fileBytes || fileBytes.byteLength === 0) {
        return errorResponse('No presentation data provided', 400);
      }

      let entries: ZipEntry[];
      const isZip = isZipBuffer(fileBytes) || uploadFileName.toLowerCase().endsWith('.zip');
      if (isZip) {
        try {
          entries = await unzipArchive(fileBytes);
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : 'corrupted ZIP archive';
          return errorResponse(`Failed to extract ZIP archive: ${message}`, 400);
        }
      } else {
        entries = [{ name: 'index.html', data: fileBytes }];
      }

      const resolvedDeck = resolveDeckEntryAndNormalize(entries);
      if (!resolvedDeck) {
        return errorResponse(
          'ZIP archive must contain an index.html presentation entry point (or presentation.html)',
          400,
        );
      }
      entries = resolvedDeck.entries;
      const indexEntry = resolvedDeck.indexEntry;

      const indexHtml = new TextDecoder('utf-8').decode(indexEntry.data);
      const parsedDeck = parseRevealDeckHtml(indexHtml);

      const presentationId = generateSecureId('pres');
      const finalTitle = titleOverride?.trim() || parsedDeck.title || 'Untitled Presentation';

      const slides: SlideMetadata[] = parsedDeck.slides.map((s) => ({
        ...s,
        presentationId,
        title: sanitizeText(s.title),
      }));

      const revision = 'rev-1';
      const now = new Date().toISOString();
      const presentation: Presentation = {
        id: presentationId,
        title: sanitizeText(finalTitle),
        description: descriptionOverride ? sanitizeText(descriptionOverride) : undefined,
        eventName: eventNameOverride ? sanitizeText(eventNameOverride) : undefined,
        revision,
        revisionHash: sha256Hex(indexHtml),
        status: 'draft',
        endingSlideId: slides[slides.length - 1]?.id || 'slide-1',
        branding: { colors: { primary: '#2563eb' } },
        slides,
        createdAt: now,
        updatedAt: now,
      };

      store.presentations.set(presentationId, presentation);
      store.slides.set(presentationId, slides);
      await persistPresentationToD1(env, presentation, slides);
      await persistDeckAssets(env, presentationId, revision, entries, now);

      return jsonResponse(
        {
          presentation,
          slides,
          fileCount: entries.length,
          deckUrl: `/deck/${presentationId}/index.html`,
        },
        201,
      );
    }

    // 1c. POST /api/v1/presentations/github-sync (Admin - Ingest or sync Reveal.js deck from GitHub repository)
    if (method === 'POST' && path === '/api/v1/presentations/github-sync') {
      if (!(await authorizeAdmin(request, env))) {
        return errorResponse('Unauthorized: Admin authentication required', 401);
      }

      const body = (await request.json().catch(() => null)) as {
        repoUrl?: string;
        branch?: string;
        presentationTitle?: string;
        rootFolder?: string;
        presentationId?: string;
      } | null;

      if (!body || !body.repoUrl || typeof body.repoUrl !== 'string') {
        return errorResponse('Missing or invalid repoUrl in request body', 400);
      }

      const parsedRepo = parseGitHubUrl(body.repoUrl);
      if (!parsedRepo) {
        return errorResponse(
          'Invalid GitHub repository URL. Must be in the format https://github.com/owner/repo',
          400,
        );
      }

      const owner = parsedRepo.owner;
      const repo = parsedRepo.repo;
      const requestedBranch = body.branch?.trim() || parsedRepo.branch || 'main';

      // Fetch repository archive from GitHub
      let archiveBytes: Uint8Array | null = null;
      let usedBranch = requestedBranch;

      const candidates = [
        `https://codeload.github.com/${owner}/${repo}/tar.gz/refs/heads/${requestedBranch}`,
        `https://api.github.com/repos/${owner}/${repo}/tarball/${requestedBranch}`,
        `https://codeload.github.com/${owner}/${repo}/zip/refs/heads/${requestedBranch}`,
      ];

      if (requestedBranch === 'main') {
        candidates.push(
          `https://codeload.github.com/${owner}/${repo}/tar.gz/refs/heads/master`,
          `https://codeload.github.com/${owner}/${repo}/zip/refs/heads/master`,
        );
      }

      let fetchError = '';
      for (const urlStr of candidates) {
        try {
          const ghRes = await fetch(urlStr, {
            headers: {
              'User-Agent': 'Agora-Sync-Agent/1.0',
              Accept:
                'application/vnd.github.v3+json, application/octet-stream, application/x-gzip, application/zip',
            },
          });
          if (ghRes.ok) {
            const buf = await ghRes.arrayBuffer();
            if (buf.byteLength > 0) {
              archiveBytes = new Uint8Array(buf);
              if (urlStr.includes('/master')) {
                usedBranch = 'master';
              }
              break;
            }
          } else {
            fetchError = `GitHub responded with status ${ghRes.status} ${ghRes.statusText}`;
          }
        } catch (err: unknown) {
          fetchError = err instanceof Error ? err.message : String(err);
        }
      }

      if (!archiveBytes) {
        return errorResponse(
          `Failed to fetch repository from GitHub: ${fetchError || 'Repository or branch not accessible'}`,
          400,
        );
      }

      let entries: ZipEntry[];
      try {
        entries = await unpackArchive(archiveBytes, body.rootFolder);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'unsupported archive format';
        return errorResponse(`Failed to extract repository archive: ${msg}`, 400);
      }

      const resolvedDeck = resolveDeckEntryAndNormalize(entries);
      if (!resolvedDeck) {
        return errorResponse(
          'Repository archive must contain an index.html presentation entry point (or presentation.html)',
          400,
        );
      }
      entries = resolvedDeck.entries;
      const indexEntry = resolvedDeck.indexEntry;

      const indexHtml = new TextDecoder('utf-8').decode(indexEntry.data);
      const parsedDeck = parseRevealDeckHtml(indexHtml);

      const targetPresentationId = body.presentationId?.trim();
      let existingPresentation: Presentation | null = null;
      if (targetPresentationId) {
        existingPresentation = await hydratePresentationFromD1(env, targetPresentationId);
      }
      if (!existingPresentation) {
        for (const pres of store.presentations.values()) {
          if (
            pres.githubRepoUrl &&
            pres.githubRepoUrl.toLowerCase() === body.repoUrl.trim().toLowerCase()
          ) {
            existingPresentation = pres;
            break;
          }
        }
      }

      const presentationId = existingPresentation
        ? existingPresentation.id
        : generateSecureId('pres');
      const finalTitle =
        body.presentationTitle?.trim() ||
        (existingPresentation ? existingPresentation.title : parsedDeck.title) ||
        'Untitled Presentation';

      const slides: SlideMetadata[] = parsedDeck.slides.map((s) => ({
        ...s,
        presentationId,
        title: sanitizeText(s.title),
      }));

      const revision = existingPresentation ? bumpRevision(existingPresentation.revision) : 'rev-1';
      const now = new Date().toISOString();

      const presentation: Presentation = {
        id: presentationId,
        title: sanitizeText(finalTitle),
        description: existingPresentation?.description,
        eventName: existingPresentation?.eventName,
        revision,
        revisionHash: sha256Hex(indexHtml),
        status: existingPresentation ? existingPresentation.status : 'draft',
        endingSlideId: slides[slides.length - 1]?.id || 'slide-1',
        branding: existingPresentation?.branding || { colors: { primary: '#2563eb' } },
        slides,
        githubRepoUrl: body.repoUrl.trim(),
        githubBranch: usedBranch,
        createdAt: existingPresentation?.createdAt || now,
        updatedAt: now,
      };

      store.presentations.set(presentationId, presentation);
      store.slides.set(presentationId, slides);
      await persistPresentationToD1(env, presentation, slides);
      await persistDeckAssets(env, presentationId, revision, entries, now);

      return jsonResponse(
        {
          presentation,
          slides,
          fileCount: entries.length,
          deckUrl: `/deck/${presentationId}/index.html`,
          syncedAt: now,
        },
        existingPresentation ? 200 : 201,
      );
    }

    // 2. GET /api/v1/presentations/:id
    const presMatch = path.match(/^\/api\/v1\/presentations\/([^/]+)$/);
    const navigationRulesMatch = path.match(
      /^\/api\/v1\/presentations\/([^/]+)\/navigation-rules$/,
    );
    if (navigationRulesMatch && method === 'GET') {
      if (!(await authorizeAdmin(request, env))) {
        return errorResponse('Unauthorized: Admin authentication required', 401);
      }
      const presentationId = navigationRulesMatch[1]!;
      const presentation = await hydratePresentationFromD1(env, presentationId);
      if (!presentation) return errorResponse('Presentation not found', 404);
      return jsonResponse(store.navigationRules.get(presentationId) || []);
    }

    if (navigationRulesMatch && method === 'POST') {
      if (!(await authorizeAdmin(request, env))) {
        return errorResponse('Unauthorized: Admin authentication required', 401);
      }
      const presentationId = navigationRulesMatch[1]!;
      const presentation = await hydratePresentationFromD1(env, presentationId);
      if (!presentation) return errorResponse('Presentation not found', 404);

      const rawBody = await request.json().catch(() => null);
      if (rawBody === null || typeof rawBody !== 'object') {
        return errorResponse('Invalid JSON request body', 400);
      }
      const input = rawBody as Partial<Omit<NavigationRule, 'id' | 'presentationId'>>;
      const candidate = {
        sourceSlideId: input.sourceSlideId ?? '',
        pollId: input.pollId ?? '',
        optionId: input.optionId ?? '',
        minVoteThreshold: input.minVoteThreshold ?? 1,
        minPercentageThreshold: input.minPercentageThreshold,
        targetSlideId: input.targetSlideId ?? '',
        targetHorizontalIndex: input.targetHorizontalIndex ?? Number.NaN,
        targetVerticalIndex: input.targetVerticalIndex ?? Number.NaN,
      };
      const validationError = validateNavigationRule(candidate, presentation);
      if (validationError) return errorResponse(validationError, 400);

      const rule: NavigationRule = {
        id: generateSecureId('nav-rule'),
        presentationId,
        ...candidate,
      };
      const rules = store.navigationRules.get(presentationId) || [];
      rules.push(rule);
      store.navigationRules.set(presentationId, rules);
      await persistNavigationRuleToD1(env, rule);
      return jsonResponse(rule, 201);
    }

    const navigationRuleMatch = path.match(
      /^\/api\/v1\/presentations\/([^/]+)\/navigation-rules\/([^/]+)$/,
    );
    if (navigationRuleMatch && method === 'DELETE') {
      if (!(await authorizeAdmin(request, env))) {
        return errorResponse('Unauthorized: Admin authentication required', 401);
      }
      const [, presentationId, ruleId] = navigationRuleMatch;
      const presentation = await hydratePresentationFromD1(env, presentationId!);
      if (!presentation) return errorResponse('Presentation not found', 404);
      const rules = store.navigationRules.get(presentationId!) || [];
      if (!rules.some((rule) => rule.id === ruleId))
        return errorResponse('Navigation rule not found', 404);
      store.navigationRules.set(
        presentationId!,
        rules.filter((rule) => rule.id !== ruleId),
      );
      const db = asD1(env);
      if (db) {
        await db
          .prepare('DELETE FROM navigation_rules WHERE id = ? AND presentation_id = ?')
          .bind(ruleId!, presentationId!)
          .run();
      }
      return jsonResponse({ ok: true, deleted: ruleId });
    }

    if (method === 'GET' && presMatch) {
      const id = presMatch[1]!;
      const presentation = await hydratePresentationFromD1(env, id);
      if (!presentation) {
        return errorResponse('Presentation not found', 404);
      }
      const slides = store.slides.get(id) || [];
      const assets = store.assets.get(id) || [];
      const revisionStatus = computeRevisionStatus({ ...presentation, slides }, assets);
      return jsonResponse({
        ...presentation,
        slides,
        revisionHash: revisionStatus.revisionHash,
        revisionStatus,
      });
    }

    const presentationSlugMatch = path.match(/^\/api\/v1\/presentations\/([^/]+)\/slug$/);
    if (method === 'PATCH' && presentationSlugMatch) {
      if (!(await authorizeAdmin(request, env))) {
        return errorResponse('Unauthorized: Admin authentication required', 401);
      }
      const id = presentationSlugMatch[1]!;
      const presentation = await hydratePresentationFromD1(env, id);
      if (!presentation) return errorResponse('Presentation not found', 404);
      const body = (await request.json().catch(() => null)) as { slug?: unknown } | null;
      const slug = body?.slug;
      if (
        slug !== null &&
        (typeof slug !== 'string' || slug.length > 64 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug))
      ) {
        return errorResponse(
          'Use up to 64 lowercase letters, digits, or single hyphens between words, or null to clear the slug',
          400,
        );
      }
      const db = asD1(env);
      if (db) {
        const result = await db
          .prepare(
            'UPDATE presentations SET slug = ? WHERE id = ? AND NOT EXISTS (SELECT 1 FROM presentations WHERE slug = ? AND id != ?)',
          )
          .bind(slug, id, slug, id)
          .run();
        if (result.meta.changes === 0)
          return errorResponse('Presentation slug is already in use', 409);
      } else if (
        slug &&
        Array.from(store.presentations.values()).some(
          (other) => other.id !== id && other.slug === slug,
        )
      ) {
        return errorResponse('Presentation slug is already in use', 409);
      }
      // The URL changes independently of the slide revision and its assets.
      presentation.slug = slug ?? undefined;
      return jsonResponse(presentation);
    }

    // 3. PUT & PATCH /api/v1/presentations/:id (Admin)
    if ((method === 'PATCH' || method === 'PUT') && presMatch) {
      if (!(await authorizeAdmin(request, env))) {
        return errorResponse('Unauthorized: Admin authentication required', 401);
      }
      const id = presMatch[1]!;
      const existing = await hydratePresentationFromD1(env, id);
      if (!existing) {
        return errorResponse('Presentation not found', 404);
      }

      const rawBody = await request.json().catch(() => null);
      if (rawBody === null || typeof rawBody !== 'object') {
        return errorResponse('Invalid JSON request body', 400);
      }
      const body = rawBody as Partial<Presentation>;
      const validationErr = validatePresentationPayload(body, false);
      if (validationErr) {
        return errorResponse(validationErr, 400);
      }

      const newRevision = bumpRevision(existing.revision);
      const updatedSlides = body.slides
        ? body.slides.map((s) => ({ ...s, presentationId: id, title: sanitizeText(s.title) }))
        : store.slides.get(id) || existing.slides || [];
      const updatedBranding: PresentationBranding = body.branding
        ? { colors: { ...(body.branding.colors ?? {}) }, logoAssetId: body.branding.logoAssetId }
        : {
            colors: { ...(existing.branding?.colors ?? {}) },
            logoAssetId: existing.branding?.logoAssetId,
          };

      const updatedTitle = body.title ? sanitizeText(body.title) : existing.title;
      const updatedDescription =
        body.description !== undefined ? sanitizeText(body.description) : existing.description;
      const updatedEventName =
        body.eventName !== undefined ? sanitizeText(body.eventName) : existing.eventName;
      const updatedEndingSlideId = body.endingSlideId || existing.endingSlideId;

      const updated: Presentation = {
        ...existing,
        title: updatedTitle,
        description: updatedDescription,
        eventName: updatedEventName,
        status: body.status || existing.status,
        endingSlideId: updatedEndingSlideId,
        branding: updatedBranding,
        slides: updatedSlides,
        revision: newRevision,
        revisionHash: computePresentationRevisionHash({
          title: updatedTitle,
          description: updatedDescription,
          eventName: updatedEventName,
          endingSlideId: updatedEndingSlideId,
          branding: updatedBranding,
          slides: updatedSlides,
        }),
        updatedAt: new Date().toISOString(),
      };

      store.slides.set(id, updatedSlides);
      store.presentations.set(id, updated);

      // Invalidate & purge stale assets in memory, D1, and R2
      await purgeStaleAssets(env, id, newRevision);
      await persistPresentationToD1(env, updated, updatedSlides);

      return jsonResponse(updated);
    }

    // 4. DELETE /api/v1/presentations/:id (Admin, confirmDestroy required)
    if (method === 'DELETE' && presMatch) {
      if (!(await authorizeAdmin(request, env))) {
        return errorResponse('Unauthorized: Admin authentication required', 401);
      }

      const headerConfirm = request.headers.get('x-confirm-destroy');
      const queryConfirm = url.searchParams.get('confirmDestroy');
      let bodyConfirm = false;
      try {
        const parsed = (await request.json().catch(() => ({}))) as { confirmDestroy?: boolean };
        bodyConfirm = parsed.confirmDestroy === true;
      } catch {
        bodyConfirm = false;
      }

      const confirmed = headerConfirm === 'true' || queryConfirm === 'true' || bodyConfirm;
      if (!confirmed) {
        return errorResponse(
          'Destructive action requires confirmation (confirmDestroy: true)',
          400,
        );
      }

      const id = presMatch[1]!;
      const existing = await hydratePresentationFromD1(env, id);
      if (!existing) {
        return errorResponse('Presentation not found', 404);
      }

      await purgeStaleAssets(env, id, '__deleted__');
      store.presentations.delete(id);
      store.slides.delete(id);
      store.assets.delete(id);
      store.navigationRules.delete(id);

      const db = asD1(env);
      if (db) {
        await db.prepare('DELETE FROM presentations WHERE id = ?').bind(id).run();
      }

      return jsonResponse({ ok: true, deleted: id });
    }

    // 5. POST /api/v1/presentations/:id/duplicate (Admin, SPEC-017)
    const dupMatch = path.match(/^\/api\/v1\/presentations\/([^/]+)\/duplicate$/);
    if (method === 'POST' && dupMatch) {
      if (!(await authorizeAdmin(request, env))) {
        return errorResponse('Unauthorized: Admin authentication required', 401);
      }
      const sourceId = dupMatch[1]!;
      const source = await hydratePresentationFromD1(env, sourceId);
      if (!source) {
        return errorResponse('Source presentation not found', 404);
      }

      const dupBody = (await request.json().catch(() => ({}))) as { title?: string };
      const targetId = generateSecureId('pres');
      const sourceSlides = store.slides.get(sourceId) || [];
      const clonedSlides: SlideMetadata[] = sourceSlides.map((s) => ({
        ...s,
        presentationId: targetId,
      }));
      const clonedBranding: PresentationBranding = {
        colors: { ...(source.branding?.colors ?? {}) },
        logoAssetId: source.branding?.logoAssetId,
      };
      const dupTitle = dupBody.title ? sanitizeText(dupBody.title) : `${source.title} (Copy)`;
      const now = new Date().toISOString();

      const duplicated: Presentation = {
        id: targetId,
        title: dupTitle,
        description: source.description,
        eventName: source.eventName,
        revision: 'rev-1',
        revisionHash: computePresentationRevisionHash({
          title: dupTitle,
          description: source.description,
          eventName: source.eventName,
          endingSlideId: source.endingSlideId,
          branding: clonedBranding,
          slides: clonedSlides,
        }),
        status: 'draft',
        endingSlideId: source.endingSlideId,
        branding: clonedBranding,
        slides: clonedSlides,
        createdAt: now,
        updatedAt: now,
      };

      store.presentations.set(targetId, duplicated);
      store.slides.set(targetId, clonedSlides);
      store.assets.set(targetId, []);
      await persistPresentationToD1(env, duplicated, clonedSlides);
      return jsonResponse(duplicated, 201);
    }

    // 6. POST /api/v1/presentations/:id/assets (Admin)
    const assetMatch = path.match(/^\/api\/v1\/presentations\/([^/]+)\/assets$/);
    if (method === 'POST' && assetMatch) {
      if (!(await authorizeAdmin(request, env))) {
        return errorResponse('Unauthorized: Admin authentication required', 401);
      }
      const presentationId = assetMatch[1]!;
      const presentation = await hydratePresentationFromD1(env, presentationId);
      if (!presentation) {
        return errorResponse('Presentation not found', 404);
      }

      const contentType = request.headers.get('content-type') || '';
      let assetKind: 'slide-png' | 'deck-pdf' | 'logo' = 'slide-png';
      let slideId: string | undefined = url.searchParams.get('slideId') || undefined;
      let revision = url.searchParams.get('revision') || presentation.revision;
      let rawBytes: Uint8Array;

      if (contentType.includes('application/json')) {
        const body = (await request.json()) as {
          kind?: 'slide-png' | 'deck-pdf' | 'logo';
          slideId?: string;
          revision?: string;
          base64?: string;
        };
        assetKind = body.kind || 'slide-png';
        slideId = body.slideId || slideId;
        revision = body.revision || revision;
        rawBytes = body.base64
          ? Uint8Array.from(atob(body.base64), (c) => c.charCodeAt(0))
          : new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
      } else {
        const arrayBuf = await request.arrayBuffer();
        rawBytes = new Uint8Array(arrayBuf);
        if (contentType.includes('pdf')) {
          assetKind = 'deck-pdf';
        }
      }

      if (revision !== presentation.revision) {
        return errorResponse(
          `Revision mismatch: asset revision '${revision}' does not match current presentation revision '${presentation.revision}'`,
          409,
        );
      }

      const assetId = generateSecureId('asset');
      const r2Key = `presentations/${presentationId}/${revision}/${assetKind}/${slideId ? `${slideId}.png` : 'deck.pdf'}`;

      const entry: AssetManifestEntry = {
        assetId,
        presentationId,
        revision,
        kind: assetKind,
        slideId,
        r2Key,
        contentType: assetKind === 'deck-pdf' ? 'application/pdf' : 'image/png',
        byteSize: rawBytes.byteLength,
        createdAt: new Date().toISOString(),
      };

      const existingAssets = store.assets.get(presentationId) || [];
      existingAssets.push(entry);
      store.assets.set(presentationId, existingAssets);
      store.assetBlobs.set(r2Key, { bytes: rawBytes, contentType: entry.contentType });

      const r2 = asR2(env);
      if (r2) {
        await r2.put(r2Key, rawBytes, { httpMetadata: { contentType: entry.contentType } });
      }
      const db = asD1(env);
      if (db) {
        await db
          .prepare(
            `INSERT OR REPLACE INTO asset_manifests
             (asset_id, presentation_id, revision, kind, slide_id, r2_key, content_type, byte_size, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            entry.assetId,
            entry.presentationId,
            entry.revision,
            entry.kind,
            entry.slideId ?? null,
            entry.r2Key,
            entry.contentType,
            entry.byteSize,
            entry.createdAt,
          )
          .run();
      }

      return jsonResponse(entry, 201);
    }

    // 6b. GET & PUT /api/v1/presentations/:id/editor (Admin - 2D Reveal.js Deck Document)
    const editorApiMatch = path.match(/^\/api\/v1\/presentations\/([^/]+)\/editor$/);
    if (editorApiMatch && (method === 'GET' || method === 'PUT')) {
      if (!(await authorizeAdmin(request, env))) {
        return errorResponse('Unauthorized: Admin authentication required', 401);
      }
      const presentationId = editorApiMatch[1]!;
      const existing = await hydratePresentationFromD1(env, presentationId);
      if (!existing) {
        return errorResponse('Presentation not found', 404);
      }

      const listDeckImages = (rev: string) => {
        const prefix = `presentations/${presentationId}/${rev}/deck/images/`;
        return (store.assets.get(presentationId) || [])
          .filter((a) => a.revision === rev && a.r2Key.startsWith(prefix))
          .map((a) => {
            const filename = a.r2Key.slice(prefix.length);
            return {
              filename,
              relativePath: `images/${filename}`,
              url: `/deck/${encodeURIComponent(presentationId)}/images/${encodeURIComponent(filename)}`,
              contentType: a.contentType,
              byteSize: a.byteSize,
            };
          });
      };

      if (method === 'GET') {
        let document: DeckDocument | null = null;
        const deckJsonAsset = await readDeckAsset(
          env,
          presentationId,
          existing.revision,
          'deck.json',
        );
        if (deckJsonAsset) {
          try {
            document = JSON.parse(new TextDecoder().decode(deckJsonAsset.bytes)) as DeckDocument;
          } catch {
            document = null;
          }
        }
        if (!document) {
          const indexAsset = await readDeckAsset(
            env,
            presentationId,
            existing.revision,
            'index.html',
          );
          if (indexAsset) {
            document = extractDeckDocumentFromHtml(
              new TextDecoder().decode(indexAsset.bytes),
              existing.title,
            );
          }
        }
        if (!document) {
          document = createDefaultDeckDocument(
            existing.title,
            store.slides.get(presentationId) || existing.slides,
          );
        }

        return jsonResponse({
          presentation: existing,
          document,
          images: listDeckImages(existing.revision),
        });
      }

      // PUT /api/v1/presentations/:id/editor
      const body = (await request.json().catch(() => null)) as Partial<DeckDocument> | null;
      if (!body || !Array.isArray(body.slides) || body.slides.length === 0) {
        return errorResponse('Deck document must include a non-empty slides array', 400);
      }

      let theme: RevealTheme = 'black';
      if (body.theme !== undefined) {
        if (!isValidRevealTheme(body.theme)) {
          return errorResponse('Invalid Reveal.js theme', 400);
        }
        theme = body.theme;
      }
      let transition: RevealTransition = 'slide';
      if (body.transition !== undefined) {
        if (!isValidRevealTransition(body.transition)) {
          return errorResponse('Invalid slide transition', 400);
        }
        transition = body.transition;
      }

      const docTitle = sanitizeText(body.title || existing.title) || existing.title;
      const { slides: normalizedSlides, metadata } = normalizeDeckSlides(
        body.slides as EditorSlide[],
        presentationId,
      );
      const normalizedDoc: DeckDocument = {
        title: docTitle,
        theme,
        transition,
        customCss: typeof body.customCss === 'string' ? body.customCss : undefined,
        slides: normalizedSlides,
      };

      const compiledHtml = compileDeckToRevealHtml(normalizedDoc);
      const newRevision = bumpRevision(existing.revision);
      const now = new Date().toISOString();
      const endingSlideId = metadata[metadata.length - 1]?.id || existing.endingSlideId;

      const updated: Presentation = {
        ...existing,
        title: docTitle,
        revision: newRevision,
        revisionHash: sha256Hex(compiledHtml),
        endingSlideId,
        slides: metadata,
        updatedAt: now,
      };

      // Carry forward uploaded deck images from the previous revision
      const entries: ZipEntry[] = [
        { name: 'index.html', data: new TextEncoder().encode(compiledHtml) },
        { name: 'deck.json', data: new TextEncoder().encode(JSON.stringify(normalizedDoc)) },
      ];
      for (const img of listDeckImages(existing.revision)) {
        const prevAsset = await readDeckAsset(
          env,
          presentationId,
          existing.revision,
          img.relativePath,
        );
        if (prevAsset) {
          entries.push({ name: img.relativePath, data: prevAsset.bytes });
        }
      }

      store.slides.set(presentationId, metadata);
      store.presentations.set(presentationId, updated);
      await persistPresentationToD1(env, updated, metadata);
      await persistDeckAssets(env, presentationId, newRevision, entries, now);
      await purgeStaleAssets(env, presentationId, newRevision);

      return jsonResponse({
        presentation: updated,
        document: normalizedDoc,
        slides: metadata,
        deckUrl: `/deck/${presentationId}/index.html`,
      });
    }

    // 6c. POST /api/v1/presentations/:id/deck-assets (Admin - Upload image for 2D editor)
    const deckAssetUploadMatch = path.match(/^\/api\/v1\/presentations\/([^/]+)\/deck-assets$/);
    if (method === 'POST' && deckAssetUploadMatch) {
      if (!(await authorizeAdmin(request, env))) {
        return errorResponse('Unauthorized: Admin authentication required', 401);
      }
      const presentationId = deckAssetUploadMatch[1]!;
      const presentation = await hydratePresentationFromD1(env, presentationId);
      if (!presentation) {
        return errorResponse('Presentation not found', 404);
      }

      const contentTypeHeader = request.headers.get('content-type') || '';
      let rawName = 'image.png';
      let bytes: Uint8Array;
      let mime = 'image/png';

      if (contentTypeHeader.includes('multipart/form-data')) {
        const fd = await request.formData().catch(() => null);
        const file = fd?.get('file');
        if (!file || typeof file === 'string') {
          return errorResponse('Missing image file in multipart payload', 400);
        }
        const f = file as File;
        rawName = f.name || rawName;
        mime = f.type || getMimeType(rawName);
        bytes = new Uint8Array(await f.arrayBuffer());
      } else {
        const body = (await request.json().catch(() => null)) as {
          filename?: string;
          contentType?: string;
          base64?: string;
        } | null;
        if (!body?.base64) {
          return errorResponse('Request must contain multipart file or JSON base64 image', 400);
        }
        rawName = body.filename || rawName;
        mime = body.contentType || getMimeType(rawName);
        bytes = Uint8Array.from(atob(body.base64), (c) => c.codePointAt(0) ?? 0);
      }

      const allowedImageMimes = new Set([
        'image/png',
        'image/jpeg',
        'image/gif',
        'image/webp',
        'image/svg+xml',
      ]);
      if (!allowedImageMimes.has(mime)) {
        return errorResponse(`Unsupported image content type: ${mime}`, 400);
      }

      const safeBase =
        rawName
          .split(/[/\\]/)
          .pop()
          ?.replace(/[^a-zA-Z0-9._-]/g, '-') || 'image.png';
      const safeName = `${Date.now().toString(36)}-${safeBase}`;
      const relativePath = `images/${safeName}`;
      const now = new Date().toISOString();

      await persistDeckAssets(
        env,
        presentationId,
        presentation.revision,
        [{ name: relativePath, data: bytes }],
        now,
      );

      return jsonResponse(
        {
          filename: safeName,
          relativePath,
          url: `/deck/${encodeURIComponent(presentationId)}/${relativePath}`,
          contentType: mime,
          byteSize: bytes.byteLength,
        },
        201,
      );
    }

    // 7. POST /api/v1/presentations/:id/sessions (Admin/Presenter)
    const sessionCreateMatch = path.match(/^\/api\/v1\/presentations\/([^/]+)\/sessions$/);
    if (method === 'POST' && sessionCreateMatch) {
      if (!(await authorizeAdmin(request, env))) {
        return errorResponse('Unauthorized: Admin authentication required', 401);
      }
      const presentationId = sessionCreateMatch[1]!;
      const presentation = await hydratePresentationFromD1(env, presentationId);
      if (!presentation) {
        return errorResponse('Presentation not found', 404);
      }

      const body = (await request.json().catch(() => ({}))) as {
        status?: 'scheduled' | 'live';
      };
      const initialStatus = body.status === 'scheduled' ? 'scheduled' : 'live';

      const sessionId = live?.id ?? generateSecureId('session');
      const presenterToken = generateSecureId('tok-pres');
      const slides = store.slides.get(presentationId) || [];
      const firstSlideId = initialStatus === 'live' ? slides[0]?.id || null : null;

      const audienceOrigin = publicOrigin || url.origin;
      const audienceUrl = `${audienceOrigin}/audience/${sessionId}`;
      const qrSvg = await QRCode.toString(audienceUrl, {
        type: 'svg',
        margin: 2,
        width: 180,
        color: { dark: '#0f172a', light: '#ffffff' },
      });
      const qrCodeDataUrl = `data:image/svg+xml;utf8,${encodeURIComponent(qrSvg)}`;

      const session: PresentationSession = {
        id: sessionId,
        presentationId,
        presentationRevision: presentation.revision,
        status: initialStatus,
        currentSlideId: firstSlideId,
        revealedSlideIds: firstSlideId ? [firstSlideId] : [],
        pdfDownloadUnlocked: false,
        audienceUrl,
        qrCodeDataUrl,
        connectedParticipants: 0,
        startedAt: initialStatus === 'live' ? new Date().toISOString() : undefined,
      };

      store.sessions.set(sessionId, session);
      store.presenterTokens.set(sessionId, presenterToken);
      store.questions.set(sessionId, []);
      store.reactions.set(sessionId, new Map());
      store.polls.set(sessionId, []);
      store.wordClouds.set(sessionId, []);

      await persistSessionToDO(env, session, presenterToken);
      broadcastRealtimeEvent(sessionId, 'session.state', session);

      return jsonResponse({ ...session, presenterToken }, 201);
    }

    // 7b. POST /api/v1/sessions/:id/start (Transition scheduled -> live, SPEC-002)
    const startMatch = path.match(/^\/api\/v1\/sessions\/([^/]+)\/start$/);
    if (method === 'POST' && startMatch) {
      const sessionId = startMatch[1]!;
      const session = await hydrateSessionFromDO(env, sessionId);
      if (!session) {
        return errorResponse('Session not found', 404);
      }
      if (!(await authorizePresenter(request, env, sessionId))) {
        return errorResponse('Unauthorized: Presenter authentication required', 403);
      }
      if (session.status === 'completed') {
        return errorResponse('Cannot start a completed session', 400);
      }

      const slides = store.slides.get(session.presentationId) || [];
      const started = startScheduledSession(session, slides, 'presenter');
      store.sessions.set(sessionId, started);
      await persistSessionToDO(env, started);
      broadcastRealtimeEvent(sessionId, 'session.state', started);

      return jsonResponse(started);
    }

    // 8. POST /api/v1/sessions/:id/join (Anonymous attendee join)
    const joinMatch = path.match(/^\/api\/v1\/sessions\/([^/]+)\/join$/);
    if (method === 'POST' && joinMatch) {
      const sessionId = joinMatch[1]!;
      const session = await hydrateSessionFromDO(env, sessionId);
      if (!session) {
        return errorResponse('Session not found', 404);
      }
      if (session.status === 'completed') {
        return errorResponse('Cannot join completed session', 400);
      }

      const body = (await request.json().catch(() => ({}))) as { displayName?: string };
      const participantId = generateSecureId('part');
      const token = generateSecureId('ptok');

      const participant: ParticipantIdentity = {
        id: participantId,
        sessionId,
        token,
        displayName: body.displayName ? sanitizeText(body.displayName) : undefined,
        joinedAt: new Date().toISOString(),
      };

      store.participants.set(participantId, participant);
      store.participantTokens.set(token, participantId);
      session.connectedParticipants = (session.connectedParticipants ?? 0) + 1;

      persistParticipantToDO(env, participant);
      await persistSessionToDO(env, session);

      broadcastRealtimeEvent(sessionId, 'session.joined', {
        participantId,
        displayName: participant.displayName,
        connectedParticipants: session.connectedParticipants,
      });

      return jsonResponse(participant, 201);
    }

    // 9. GET /api/v1/sessions/:id (Audience-safe state)
    const sessionGetMatch = path.match(/^\/api\/v1\/sessions\/([^/]+)$/);
    if (method === 'GET' && sessionGetMatch) {
      const sessionId = sessionGetMatch[1]!;
      const session = await hydrateSessionFromDO(env, sessionId);
      if (!session) {
        return errorResponse('Session not found', 404);
      }

      await hydratePresentationFromD1(env, session.presentationId);
      const slides = store.slides.get(session.presentationId) || [];
      const presentationAssets = store.assets.get(session.presentationId) || [];
      const currentRevAssets = presentationAssets.filter(
        (a) => a.revision === session.presentationRevision,
      );

      const availablePngSlideIds = currentRevAssets
        .filter((a) => a.kind === 'slide-png' && a.slideId)
        .map((a) => a.slideId as string);

      const pdfAvailable = currentRevAssets.some((a) => a.kind === 'deck-pdf');

      const questions = store.questions.get(sessionId) || [];
      const sessionPolls = store.polls.get(sessionId) || [];
      const isPresenter = await authorizePresenter(request, env, sessionId);
      const accessiblePolls = isPresenter
        ? sessionPolls
        : sessionPolls.filter((poll) => isSlideRevealed(session, poll.slideId));
      const activePolls: PollResultsSummary[] = accessiblePolls.map((poll) => {
        const summary = buildPollResultsSummary(poll);
        if (!isPresenter && !poll.resultsRevealed) {
          summary.totalResponses = 0;
          summary.averageRating = undefined;
          summary.countsByOptionId = Object.fromEntries(
            poll.options.map((option) => [option.id, 0]),
          );
        }
        return summary;
      });

      const sessionWordClouds = store.wordClouds.get(sessionId) || [];
      const accessibleWordClouds = isPresenter
        ? sessionWordClouds
        : sessionWordClouds.filter((wc) => isSlideRevealed(session, wc.slideId));
      const activeWordClouds: WordCloudAggregate[] = accessibleWordClouds.map((wc) =>
        buildWordCloudAggregate(wc),
      );

      const reactionMap = store.reactions.get(sessionId) || new Map();
      const reactionSummary: Record<string, ReactionCounts> = {};
      for (const [sId, counts] of reactionMap.entries()) {
        reactionSummary[sId] = { ...counts };
      }

      const view: AudienceSafeSessionView = {
        session,
        slides,
        availablePngSlideIds,
        pdfAvailable,
        questions,
        activePolls,
        activeWordClouds,
        reactionSummary,
      };

      return jsonResponse(view);
    }

    // 10. POST /api/v1/sessions/:id/slide (Authorized Presenter)
    const slideMatch = path.match(/^\/api\/v1\/sessions\/([^/]+)\/slide$/);
    if (method === 'POST' && slideMatch) {
      const sessionId = slideMatch[1]!;
      const session = await hydrateSessionFromDO(env, sessionId);
      if (!(await authorizePresenter(request, env, sessionId))) {
        return errorResponse('Unauthorized: Presenter authentication required', 403);
      }
      if (!session) {
        return errorResponse('Session not found', 404);
      }

      const body = (await request.json().catch(() => ({}))) as {
        slideId?: string;
        indexh?: number;
        indexv?: number;
        horizontalIndex?: number;
        verticalIndex?: number;
        timestamp?: string;
      };
      if (!body.slideId) {
        return errorResponse('slideId is required', 400);
      }

      const slideId = body.slideId;
      const horizontalIndex =
        typeof body.horizontalIndex === 'number'
          ? body.horizontalIndex
          : typeof body.indexh === 'number'
            ? body.indexh
            : 0;
      const verticalIndex =
        typeof body.verticalIndex === 'number'
          ? body.verticalIndex
          : typeof body.indexv === 'number'
            ? body.indexv
            : 0;
      const timestamp =
        typeof body.timestamp === 'string' ? body.timestamp : new Date().toISOString();

      session.currentSlideId = slideId;

      if (!session.revealedSlideIds.includes(slideId)) {
        session.revealedSlideIds.push(slideId);
      }

      const presentation = await hydratePresentationFromD1(env, session.presentationId);
      let unlockedJustNow = false;
      if (presentation?.endingSlideId === slideId && !session.pdfDownloadUnlocked) {
        session.pdfDownloadUnlocked = true;
        unlockedJustNow = true;
      }

      await persistSessionToDO(env, session);

      broadcastRealtimeEvent(sessionId, 'slide.changed', {
        slideId,
        horizontalIndex,
        verticalIndex,
        timestamp,
        revealedSlideIds: session.revealedSlideIds,
      });

      if (unlockedJustNow) {
        broadcastRealtimeEvent(sessionId, 'presentation.download.unlocked', {
          sessionId,
          unlockedAt: new Date().toISOString(),
        });
      }

      return jsonResponse(session);
    }

    // 11. POST /api/v1/sessions/:id/complete (Authorized Presenter explicit session completion)
    const completeMatch = path.match(/^\/api\/v1\/sessions\/([^/]+)\/complete$/);
    if (method === 'POST' && completeMatch) {
      const sessionId = completeMatch[1]!;
      const session = await hydrateSessionFromDO(env, sessionId);
      if (!(await authorizePresenter(request, env, sessionId))) {
        return errorResponse('Unauthorized: Presenter authentication required', 403);
      }
      if (!session) {
        return errorResponse('Session not found', 404);
      }

      session.status = 'completed';
      session.completedAt = new Date().toISOString();

      await persistSessionToDO(env, session);
      broadcastRealtimeEvent(sessionId, 'session.state', session);
      return jsonResponse(session);
    }

    // 12. GET /api/v1/sessions/:id/slides/:slideId (Server-side validation for revealed slide)
    const slideDetailMatch = path.match(/^\/api\/v1\/sessions\/([^/]+)\/slides\/([^/]+)$/);
    if (method === 'GET' && slideDetailMatch) {
      const sessionId = slideDetailMatch[1]!;
      const slideId = slideDetailMatch[2]!;

      const session = await hydrateSessionFromDO(env, sessionId);
      if (!session) {
        return errorResponse('Session not found', 404);
      }

      if (!session.revealedSlideIds.includes(slideId)) {
        return errorResponse('Slide has not been revealed yet', 403);
      }

      await hydratePresentationFromD1(env, session.presentationId);
      const slides = store.slides.get(session.presentationId) || [];
      const slide = slides.find((s) => s.id === slideId);
      if (!slide) {
        return errorResponse('Slide not found', 404);
      }

      return jsonResponse(slide);
    }

    // 13. GET & POST /api/v1/sessions/:id/questions
    const questionsMatch = path.match(/^\/api\/v1\/sessions\/([^/]+)\/questions$/);
    if (method === 'GET' && questionsMatch) {
      const sessionId = questionsMatch[1]!;
      let list = store.questions.get(sessionId);
      if (!list || list.length === 0) {
        await hydrateSessionFromDO(env, sessionId);
        list = store.questions.get(sessionId) || [];
      }
      const rawSlideIdFilter = url.searchParams.get('slideId');
      const slideIdFilter = rawSlideIdFilter ? rawSlideIdFilter.split(/[#/:]/)[0]!.trim() : null;
      const filtered = slideIdFilter ? list.filter((q) => q.slideId === slideIdFilter) : list;

      const rawSortBy = url.searchParams.get('sortBy');
      const sortBy =
        rawSortBy === 'time' || rawSortBy === 'created' || rawSortBy === 'createdAt'
          ? 'time'
          : 'votes';
      const rawOrder = url.searchParams.get('order');
      const order = rawOrder === 'asc' ? 'asc' : 'desc';

      const sorted = sortQuestions(filtered, sortBy, order);
      return jsonResponse(sorted);
    }

    if (method === 'POST' && questionsMatch) {
      const sessionId = questionsMatch[1]!;
      const participant = getParticipantFromToken(request, sessionId);
      if (!participant) {
        return errorResponse('Unauthorized participant', 401);
      }

      if (!rateLimiter.check(`q:${participant.id}`, maxQuestions, rateWindowMs)) {
        return errorResponse('Rate limit exceeded. Please slow down.', 429);
      }

      let session = store.sessions.get(sessionId);
      if (!session) {
        session = (await hydrateSessionFromDO(env, sessionId)) ?? undefined;
      }
      if (!session) {
        return errorResponse('Session not found', 404);
      }

      const body = (await request.json().catch(() => ({}))) as {
        slideId?: string;
        content?: string;
        participantName?: string;
      };

      const rawSlideId =
        typeof body.slideId === 'string' ? body.slideId.split(/[#/:]/)[0]!.trim() : '';

      if (!rawSlideId || !body.content) {
        return errorResponse('slideId and content are required', 400);
      }

      if (!session.revealedSlideIds.includes(rawSlideId)) {
        return errorResponse('Slide has not been revealed yet', 403);
      }

      let question: AudienceQuestion;
      try {
        question = createAudienceQuestion({
          id: generateSecureId('q'),
          sessionId,
          slideId: rawSlideId,
          participantId: participant.id,
          rawContent: body.content,
          rawParticipantName: body.participantName ?? participant.displayName,
        });
      } catch (err) {
        return errorResponse((err as Error).message || 'Invalid question content', 400);
      }

      const qList = store.questions.get(sessionId) || [];
      qList.push(question);
      store.questions.set(sessionId, qList);

      persistQuestionToDO(env, question);
      broadcastRealtimeEvent(sessionId, 'question.submitted', question);
      return jsonResponse(question, 201);
    }

    // 14. POST /api/v1/sessions/:id/questions/:questionId/upvote (Idempotent toggle upvote)
    const upvoteMatch = path.match(/^\/api\/v1\/sessions\/([^/]+)\/questions\/([^/]+)\/upvote$/);
    if (method === 'POST' && upvoteMatch) {
      const sessionId = upvoteMatch[1]!;
      const questionId = upvoteMatch[2]!;

      const participant = getParticipantFromToken(request, sessionId);
      if (!participant) {
        return errorResponse('Unauthorized participant', 401);
      }

      const session = await hydrateSessionFromDO(env, sessionId);
      if (!session) {
        return errorResponse('Session not found', 404);
      }

      let qList = store.questions.get(sessionId);
      if (!qList || qList.length === 0) {
        await hydrateSessionFromDO(env, sessionId);
        qList = store.questions.get(sessionId) || [];
      }

      const question = qList.find((q) => q.id === questionId);
      if (!question) {
        return errorResponse('Question not found', 404);
      }

      // Authoritative revelation access control: question slide must be revealed (SPEC-005, SPEC-007)
      if (!isSlideRevealed(session, question.slideId)) {
        return errorResponse('Slide has not been revealed yet', 403);
      }

      let upvotedSet = store.questionUpvotes.get(questionId);
      if (!upvotedSet) {
        upvotedSet = new Set(question.upvotedByParticipantIds ?? []);
        store.questionUpvotes.set(questionId, upvotedSet);
      }

      let userUpvoted = false;
      if (upvotedSet.has(participant.id)) {
        upvotedSet.delete(participant.id);
        question.upvotes = Math.max(0, question.upvotes - 1);
        userUpvoted = false;
      } else {
        upvotedSet.add(participant.id);
        question.upvotes += 1;
        userUpvoted = true;
      }
      question.upvotedByParticipantIds = Array.from(upvotedSet);

      const doState = asDO(env, sessionId);
      if (doState) {
        if (userUpvoted) {
          doState.storage.sql.exec(
            `INSERT OR REPLACE INTO question_upvotes (question_id, participant_id, session_id, created_at)
             VALUES (?, ?, ?, ?)`,
            questionId,
            participant.id,
            sessionId,
            new Date().toISOString(),
          );
        } else {
          doState.storage.sql.exec(
            'DELETE FROM question_upvotes WHERE question_id = ? AND participant_id = ?',
            questionId,
            participant.id,
          );
        }
        doState.storage.sql.exec(
          'UPDATE questions SET upvotes = ? WHERE id = ? AND session_id = ?',
          question.upvotes,
          questionId,
          sessionId,
        );
      }

      broadcastRealtimeEvent(sessionId, 'question.upvoted', {
        questionId,
        voteCount: question.upvotes,
        upvotes: question.upvotes,
        participantId: participant.id,
        hasUpvoted: userUpvoted,
        userUpvoted,
      });

      return jsonResponse({
        ...question,
        voteCount: question.upvotes,
        hasUpvoted: userUpvoted,
        userUpvoted,
      });
    }

    // 15. PATCH /api/v1/sessions/:id/questions/:questionId (Presenter marks answered/dismissed)
    const questionUpdateMatch = path.match(/^\/api\/v1\/sessions\/([^/]+)\/questions\/([^/]+)$/);
    if (method === 'PATCH' && questionUpdateMatch) {
      const sessionId = questionUpdateMatch[1]!;
      if (!(await authorizePresenter(request, env, sessionId))) {
        return errorResponse('Unauthorized: Presenter authentication required', 403);
      }

      const questionId = questionUpdateMatch[2]!;
      const qList = store.questions.get(sessionId) || [];
      const question = qList.find((q) => q.id === questionId);
      if (!question) {
        return errorResponse('Question not found', 404);
      }

      const body = (await request.json().catch(() => ({}))) as {
        status?: 'pending' | 'answered' | 'dismissed';
      };
      if (!body.status || !['pending', 'answered', 'dismissed'].includes(body.status)) {
        return errorResponse("status must be 'pending', 'answered', or 'dismissed'", 400);
      }

      const updated = updateQuestionStatus(question, body.status);
      const idx = qList.findIndex((q) => q.id === questionId);
      if (idx >= 0) {
        qList[idx] = updated;
      }

      updateQuestionStatusInDO(env, sessionId, questionId, body.status);
      broadcastRealtimeEvent(sessionId, 'question.updated', updated);
      return jsonResponse(updated);
    }

    // 16. POST /api/v1/sessions/:id/reactions (Emoji reactions 👍 🤔 ❤️ 😴)
    const reactionMatch = path.match(/^\/api\/v1\/sessions\/([^/]+)\/reactions$/);
    if (method === 'POST' && reactionMatch) {
      const sessionId = reactionMatch[1]!;
      const participant = getParticipantFromToken(request, sessionId);
      if (!participant) {
        return errorResponse('Unauthorized participant', 401);
      }

      if (!rateLimiter.check(`react:${participant.id}`, maxReactions, rateWindowMs)) {
        return errorResponse('Rate limit exceeded. Please slow down.', 429);
      }

      const session = store.sessions.get(sessionId);
      if (!session) {
        return errorResponse('Session not found', 404);
      }

      const body = (await request.json().catch(() => ({}))) as {
        slideId?: string;
        reaction?: Reaction;
      };

      if (!body.slideId || !body.reaction) {
        return errorResponse('slideId and reaction are required', 400);
      }

      if (!ALLOWED_REACTIONS.includes(body.reaction)) {
        return errorResponse('Invalid reaction emoji', 400);
      }

      if (!session.revealedSlideIds.includes(body.slideId)) {
        return errorResponse('Slide has not been revealed yet', 403);
      }

      const coordinator = getCoordinator(sessionId);
      const currentCounts = coordinator.recordReaction(body.slideId, body.reaction);

      broadcastRealtimeEvent(sessionId, 'reaction.added', {
        slideId: body.slideId,
        reaction: body.reaction,
        counts: currentCounts,
      });

      return jsonResponse({ ok: true, summary: currentCounts });
    }

    // 17. GET /api/v1/sessions/:id/polls (List polls)
    const pollListMatch = path.match(/^\/api\/v1\/sessions\/([^/]+)\/polls$/);
    if (method === 'GET' && pollListMatch) {
      const sessionId = pollListMatch[1]!;
      const session = await hydrateSessionFromDO(env, sessionId);
      if (!session) {
        return errorResponse('Session not found', 404);
      }
      const isPresenter = await authorizePresenter(request, env, sessionId);
      const pollList = store.polls.get(sessionId) || [];
      const accessiblePolls = isPresenter
        ? pollList
        : pollList.filter((p) => isSlideRevealed(session, p.slideId));
      return jsonResponse(accessiblePolls);
    }

    // 17b. POST /api/v1/sessions/:id/polls (Presenter creates poll)
    const pollCreateMatch = path.match(/^\/api\/v1\/sessions\/([^/]+)\/polls$/);
    if (method === 'POST' && pollCreateMatch) {
      const sessionId = pollCreateMatch[1]!;
      const session = await hydrateSessionFromDO(env, sessionId);
      if (!session) return errorResponse('Session not found', 404);
      if (!(await authorizePresenter(request, env, sessionId))) {
        return errorResponse('Unauthorized: Presenter authentication required', 403);
      }

      const body = (await request.json().catch(() => ({}))) as {
        slideId?: string;
        question?: string;
        type?: PollType;
        options?: Array<{ id: string; label?: string; text?: string }>;
        ratingScale?: Partial<RatingScaleConfig>;
        status?: PollStatus;
      };

      const pollType = body.type || 'single-choice';
      if (
        !['single', 'single-choice', 'multiple', 'multiple-choice', 'binary', 'rating'].includes(
          pollType,
        )
      ) {
        return errorResponse('Unsupported poll type', 400);
      }

      if (
        !body.slideId ||
        !body.question ||
        (pollType !== 'rating' && !Array.isArray(body.options))
      ) {
        return errorResponse('slideId, question, and options are required', 400);
      }
      await hydratePresentationFromD1(env, session.presentationId);
      const slides = store.slides.get(session.presentationId) || [];
      if (!slides.some((slide) => slide.id === body.slideId)) {
        return errorResponse('Poll slide is not in this presentation', 400);
      }

      let resolvedOptions = Array.isArray(body.options) ? body.options : [];
      let resolvedRatingScale: RatingScaleConfig | undefined;
      if (pollType === 'rating' && resolvedOptions.length === 0) {
        try {
          const built = buildRatingPollOptions(body.ratingScale);
          resolvedOptions = built.options;
          resolvedRatingScale = built.ratingScale;
        } catch (err: unknown) {
          return errorResponse(err instanceof Error ? err.message : 'Invalid rating scale', 400);
        }
      } else if (pollType === 'rating' && body.ratingScale) {
        resolvedRatingScale = {
          min: body.ratingScale.min ?? 1,
          max: body.ratingScale.max ?? resolvedOptions.length,
          minLabel: body.ratingScale.minLabel,
          maxLabel: body.ratingScale.maxLabel,
        };
      }

      if (resolvedOptions.length < 2 || (pollType === 'binary' && resolvedOptions.length !== 2)) {
        return errorResponse('Poll requires valid options for its type', 400);
      }
      const optionIds = resolvedOptions.map((option) => option?.id);
      if (
        optionIds.some((id) => typeof id !== 'string' || !id.trim()) ||
        new Set(optionIds).size !== optionIds.length
      ) {
        return errorResponse('Poll option IDs must be unique and non-empty', 400);
      }
      if (body.status && body.status !== 'open' && body.status !== 'draft') {
        return errorResponse('Poll must start open or draft', 400);
      }
      const question = sanitizeText(body.question);
      if (!question.trim()) return errorResponse('Poll question is required', 400);

      const normalizedOptions: PollOption[] = resolvedOptions.map((opt) => ({
        id: opt.id,
        label: sanitizeText(opt.label ?? opt.text ?? opt.id),
        text: opt.text ?? opt.label,
      }));
      if (normalizedOptions.some((option) => !option.label.trim())) {
        return errorResponse('Poll options must have labels', 400);
      }

      const poll: PollDefinition = {
        id: generateSecureId('poll'),
        sessionId,
        slideId: body.slideId,
        question,
        type: pollType,
        options: normalizedOptions,
        ratingScale: resolvedRatingScale,
        status: body.status === 'open' ? 'open' : 'draft',
        resultsRevealed: false,
      };

      const pollList = store.polls.get(sessionId) || [];
      pollList.push(poll);
      store.polls.set(sessionId, pollList);
      store.pollVotes.set(poll.id, new Map());
      persistPollToDO(env, poll);

      if (poll.status === 'open') {
        const broadcast = isSlideRevealed(session, poll.slideId)
          ? broadcastRealtimeEvent
          : broadcastRealtimeEventToPresenters;
        broadcast(sessionId, 'poll.opened', {
          pollId: poll.id,
          slideId: poll.slideId,
          question: poll.question,
          options: poll.options,
          ratingScale: poll.ratingScale,
          type: poll.type,
          status: poll.status,
          resultsRevealed: poll.resultsRevealed,
        });
      }

      return jsonResponse(poll, 201);
    }

    // 17c-d. POST /api/v1/sessions/:id/polls/:pollId/{open|close}
    const pollStatusMatch = path.match(
      /^\/api\/v1\/sessions\/([^/]+)\/polls\/([^/]+)\/(open|close)$/,
    );
    if (method === 'POST' && pollStatusMatch) {
      const [, sessionId, pollId, action] = pollStatusMatch;
      if (!(await hydrateSessionFromDO(env, sessionId!))) {
        return errorResponse('Session not found', 404);
      }
      if (!(await authorizePresenter(request, env, sessionId!))) {
        return errorResponse('Unauthorized: Presenter authentication required', 403);
      }

      const poll = store.polls.get(sessionId!)?.find((item) => item.id === pollId);
      if (!poll) return errorResponse('Poll not found', 404);

      poll.status = action === 'open' ? 'open' : 'closed';
      persistPollToDO(env, poll);
      const eventType = action === 'open' ? 'poll.opened' : 'poll.closed';
      const eventPayload =
        action === 'open'
          ? {
              pollId: poll.id,
              slideId: poll.slideId,
              question: poll.question,
              options: poll.options,
              type: poll.type,
              status: 'open',
              resultsRevealed: poll.resultsRevealed,
            }
          : { pollId: poll.id, status: 'closed' };
      if (action === 'open' && !isSlideRevealed(store.sessions.get(sessionId!)!, poll.slideId)) {
        broadcastRealtimeEventToPresenters(sessionId!, eventType, eventPayload);
      } else {
        broadcastRealtimeEvent(sessionId!, eventType, eventPayload);
      }
      const suggestions =
        action === 'close'
          ? evaluateAdaptiveNavigationRules(
              store.navigationRules.get(store.sessions.get(sessionId!)!.presentationId) || [],
              buildPollResultsSummary(poll),
            )
          : [];
      for (const suggestion of suggestions) {
        broadcastRealtimeEventToPresenters(sessionId!, 'navigation.suggested', suggestion);
      }
      return jsonResponse({ ...poll, suggestions });
    }

    // 17e. POST /api/v1/sessions/:id/polls/:pollId/reveal (Presenter reveals poll results to projector/audience)
    const pollRevealMatch = path.match(/^\/api\/v1\/sessions\/([^/]+)\/polls\/([^/]+)\/reveal$/);
    if (method === 'POST' && pollRevealMatch) {
      const sessionId = pollRevealMatch[1]!;
      const pollId = pollRevealMatch[2]!;
      if (!(await hydrateSessionFromDO(env, sessionId))) {
        return errorResponse('Session not found', 404);
      }
      if (!(await authorizePresenter(request, env, sessionId))) {
        return errorResponse('Unauthorized: Presenter authentication required', 403);
      }

      if (!(await hydrateSessionFromDO(env, sessionId))) {
        return errorResponse('Session not found', 404);
      }

      const pollList = store.polls.get(sessionId) || [];
      const poll = pollList.find((p) => p.id === pollId);
      if (!poll) {
        return errorResponse('Poll not found', 404);
      }

      poll.resultsRevealed = true;
      persistPollToDO(env, poll);

      const summary = buildPollResultsSummary(poll);
      broadcastRealtimeEvent(sessionId, 'poll.results', {
        pollId: poll.id,
        results: summary.countsByOptionId,
        totalVotes: summary.totalResponses,
        resultsRevealed: true,
        summary,
      });

      return jsonResponse(summary);
    }

    // 18. POST /api/v1/sessions/:id/polls/:pollId/vote (Attendee votes)
    const pollVoteMatch = path.match(/^\/api\/v1\/sessions\/([^/]+)\/polls\/([^/]+)\/vote$/);
    if (method === 'POST' && pollVoteMatch) {
      const sessionId = pollVoteMatch[1]!;
      const pollId = pollVoteMatch[2]!;
      await hydrateSessionFromDO(env, sessionId);

      const participant = getParticipantFromToken(request, sessionId);
      if (!participant) {
        return errorResponse('Unauthorized participant', 401);
      }

      const session = store.sessions.get(sessionId);
      if (!session) {
        return errorResponse('Session not found', 404);
      }

      const pollList = store.polls.get(sessionId) || [];
      const poll = pollList.find((p) => p.id === pollId);
      if (!poll) {
        return errorResponse('Poll not found', 404);
      }

      if (poll.status !== 'open') {
        return errorResponse('Poll is closed', 400);
      }

      if (!isSlideRevealed(session, poll.slideId)) {
        return errorResponse('Slide has not been revealed yet', 403);
      }

      const body = (await request.json().catch(() => ({}))) as {
        optionId?: string;
        selectedOptionId?: string;
        selectedOptionIds?: string[];
      };

      const selectedIds: string[] = Array.isArray(body.selectedOptionIds)
        ? body.selectedOptionIds
        : body.optionId
          ? [body.optionId]
          : body.selectedOptionId
            ? [body.selectedOptionId]
            : [];

      if (selectedIds.length === 0) {
        return errorResponse('Must select at least one option', 400);
      }
      if (new Set(selectedIds).size !== selectedIds.length) {
        return errorResponse('Duplicate option selections are not allowed', 400);
      }

      const isSingleOrBinary =
        poll.type === 'single' ||
        poll.type === 'single-choice' ||
        poll.type === 'binary' ||
        poll.type === 'rating';
      if (isSingleOrBinary && selectedIds.length !== 1) {
        return errorResponse(`Poll type '${poll.type}' requires exactly one selection`, 400);
      }

      const validOptionIds = new Set(poll.options.map((o: PollOption) => o.id));
      for (const optId of selectedIds) {
        if (!validOptionIds.has(optId)) {
          return errorResponse('Valid optionId is required', 400);
        }
      }

      let votes = store.pollVotes.get(pollId);
      if (!votes) {
        votes = new Map();
        store.pollVotes.set(pollId, votes);
      }

      // Single-choice / binary / participant uniqueness invariant per poll
      if (votes.has(participant.id)) {
        return errorResponse('Participant has already voted in this poll', 409);
      }

      votes.set(participant.id, selectedIds);
      persistPollVoteToDO(env, sessionId, pollId, participant.id, selectedIds);

      const summary = buildPollResultsSummary(poll);
      const totalResponses = summary.totalResponses;

      broadcastRealtimeEvent(sessionId, 'poll.voted', {
        pollId,
        totalResponses,
      });

      if (poll.resultsRevealed) {
        broadcastRealtimeEvent(sessionId, 'poll.results', {
          pollId: poll.id,
          results: summary.countsByOptionId,
          totalVotes: summary.totalResponses,
          resultsRevealed: true,
          summary,
        });
      }

      return jsonResponse({ ok: true, summary });
    }

    // 19a. GET /api/v1/sessions/:id/wordclouds (List word clouds)
    const wcListMatch = path.match(/^\/api\/v1\/sessions\/([^/]+)\/wordclouds$/);
    if (method === 'GET' && wcListMatch) {
      const sessionId = wcListMatch[1]!;
      const session = await hydrateSessionFromDO(env, sessionId);
      if (!session) {
        return errorResponse('Session not found', 404);
      }
      const isPresenter = await authorizePresenter(request, env, sessionId);
      const list = store.wordClouds.get(sessionId) || [];
      const accessible = isPresenter
        ? list
        : list.filter((wc) => isSlideRevealed(session, wc.slideId));
      return jsonResponse(accessible.map((wc) => buildWordCloudAggregate(wc)));
    }

    // 19b. POST /api/v1/sessions/:id/wordclouds (Presenter creates prompt)
    const wcCreateMatch = path.match(/^\/api\/v1\/sessions\/([^/]+)\/wordclouds$/);
    if (method === 'POST' && wcCreateMatch) {
      const sessionId = wcCreateMatch[1]!;
      const session = await hydrateSessionFromDO(env, sessionId);
      if (!session) {
        return errorResponse('Session not found', 404);
      }
      if (!(await authorizePresenter(request, env, sessionId))) {
        return errorResponse('Unauthorized: Presenter authentication required', 403);
      }

      const body = (await request.json().catch(() => ({}))) as {
        slideId?: string;
        prompt?: string;
        status?: WordCloudStatus;
      };

      const sanitizedPrompt = body.prompt ? sanitizeText(body.prompt).trim() : '';
      if (!body.slideId || !sanitizedPrompt) {
        return errorResponse('slideId and prompt are required', 400);
      }
      await hydratePresentationFromD1(env, session.presentationId);
      const slides = store.slides.get(session.presentationId) || [];
      if (slides.length > 0 && !slides.some((slide) => slide.id === body.slideId)) {
        return errorResponse('Word cloud slide is not in this presentation', 400);
      }
      if (body.status && body.status !== 'open' && body.status !== 'draft') {
        return errorResponse('Word cloud must start open or draft', 400);
      }

      const prompt: WordCloudPrompt = {
        id: generateSecureId('wc'),
        sessionId,
        slideId: body.slideId,
        prompt: sanitizedPrompt,
        status: body.status === 'draft' ? 'draft' : 'open',
      };

      const promptList = store.wordClouds.get(sessionId) || [];
      promptList.push(prompt);
      store.wordClouds.set(sessionId, promptList);
      store.wordCloudSubmissions.set(prompt.id, []);
      persistWordCloudPromptToDO(env, prompt);
      broadcastWordCloudUpdate(session, prompt);

      return jsonResponse(prompt, 201);
    }

    // 19c. POST /api/v1/sessions/:id/wordclouds/:promptId/{open|close|reset}
    const wcActionMatch = path.match(
      /^\/api\/v1\/sessions\/([^/]+)\/wordclouds\/([^/]+)\/(open|close|reset)$/,
    );
    if (method === 'POST' && wcActionMatch) {
      const [, sessionId, promptId, action] = wcActionMatch;
      const session = await hydrateSessionFromDO(env, sessionId!);
      if (!session) {
        return errorResponse('Session not found', 404);
      }
      if (!(await authorizePresenter(request, env, sessionId!))) {
        return errorResponse('Unauthorized: Presenter authentication required', 403);
      }

      const prompt = store.wordClouds.get(sessionId!)?.find((p) => p.id === promptId);
      if (!prompt) {
        return errorResponse('Word cloud prompt not found', 404);
      }

      if (action === 'reset') {
        store.wordCloudSubmissions.set(prompt.id, []);
        clearWordCloudSubmissionsInDO(env, sessionId!, prompt.id);
      } else {
        prompt.status = action === 'open' ? 'open' : 'closed';
        persistWordCloudPromptToDO(env, prompt);
      }

      return jsonResponse(broadcastWordCloudUpdate(session, prompt));
    }

    // 20. POST /api/v1/sessions/:id/wordclouds/:promptId/submit (Attendee submits term)
    const wcSubmitMatch = path.match(/^\/api\/v1\/sessions\/([^/]+)\/wordclouds\/([^/]+)\/submit$/);
    if (method === 'POST' && wcSubmitMatch) {
      const sessionId = wcSubmitMatch[1]!;
      const promptId = wcSubmitMatch[2]!;
      await hydrateSessionFromDO(env, sessionId);

      const participant = getParticipantFromToken(request, sessionId);
      if (!participant) {
        return errorResponse('Unauthorized participant', 401);
      }

      if (!rateLimiter.check(`wc:${participant.id}`, 10, rateWindowMs)) {
        return errorResponse('Rate limit exceeded. Please slow down.', 429);
      }

      const promptList = store.wordClouds.get(sessionId) || [];
      const prompt = promptList.find((p) => p.id === promptId);
      if (!prompt) {
        return errorResponse('Word cloud prompt not found', 404);
      }

      if (prompt.status !== 'open') {
        return errorResponse('Word cloud prompt is closed', 400);
      }

      const session = store.sessions.get(sessionId);
      if (!session) {
        return errorResponse('Session not found', 404);
      }

      if (!isSlideRevealed(session, prompt.slideId)) {
        return errorResponse('Slide has not been revealed yet', 403);
      }

      const body = (await request.json().catch(() => ({}))) as { term?: string };
      if (!body.term) {
        return errorResponse('term is required', 400);
      }

      const normalized = normalizeWordCloudTerm(body.term);
      if (!normalized) {
        return errorResponse('Invalid term', 400);
      }

      let subs = store.wordCloudSubmissions.get(promptId);
      if (!subs) {
        subs = [];
        store.wordCloudSubmissions.set(promptId, subs);
      }
      subs.push({ participantId: participant.id, term: normalized });
      persistWordCloudSubmissionToDO(
        env,
        sessionId,
        promptId,
        prompt.slideId,
        participant.id,
        sanitizeText(body.term),
        normalized,
      );

      const aggregate = buildWordCloudAggregate(prompt);

      broadcastRealtimeEvent(sessionId, 'wordcloud.updated', aggregate);
      return jsonResponse(aggregate);
    }

    // 21. GET /api/v1/sessions/:id/slides/:slideId/download (Authorized PNG download)
    const pngDownloadMatch = path.match(
      /^\/api\/v1\/sessions\/([^/]+)\/slides\/([^/]+)\/download$/,
    );
    if (method === 'GET' && pngDownloadMatch) {
      const sessionId = pngDownloadMatch[1]!;
      const slideId = pngDownloadMatch[2]!;

      const session = store.sessions.get(sessionId);
      if (!session) {
        return errorResponse('Session not found', 404);
      }

      // Must be revealed
      if (!session.revealedSlideIds.includes(slideId)) {
        return errorResponse('Slide has not been revealed yet', 403);
      }

      // Check current-revision PNG asset
      const assets = store.assets.get(session.presentationId) || [];
      const asset = assets.find(
        (a) =>
          a.revision === session.presentationRevision &&
          a.kind === 'slide-png' &&
          a.slideId === slideId,
      );

      if (!asset) {
        return errorResponse('Slide image not found for current revision', 404);
      }

      const blob = store.assetBlobs.get(asset.r2Key);
      const bytes = blob ? blob.bytes : new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

      return new Response(bytes.buffer as ArrayBuffer, {
        headers: {
          'Content-Type': 'image/png',
          'Content-Disposition': `inline; filename="${slideId}.png"`,
          'Cache-Control': 'private, no-cache',
        },
      });
    }

    // 22. GET /api/v1/sessions/:id/download (Authorized Full PDF download)
    const pdfDownloadMatch = path.match(/^\/api\/v1\/sessions\/([^/]+)\/download$/);
    if (method === 'GET' && pdfDownloadMatch) {
      const sessionId = pdfDownloadMatch[1]!;
      const session = store.sessions.get(sessionId);
      if (!session) {
        return errorResponse('Session not found', 404);
      }

      // Must be unlocked
      if (!session.pdfDownloadUnlocked) {
        return errorResponse(
          'Full presentation PDF download is locked until presenter reaches ending slide',
          403,
        );
      }

      // Check current-revision PDF asset
      const assets = store.assets.get(session.presentationId) || [];
      const asset = assets.find(
        (a) => a.revision === session.presentationRevision && a.kind === 'deck-pdf',
      );

      if (!asset) {
        return errorResponse('Presentation PDF not found for current revision', 404);
      }

      const blob = store.assetBlobs.get(asset.r2Key);
      const bytes = blob
        ? blob.bytes
        : new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]);

      return new Response(bytes.buffer as ArrayBuffer, {
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': 'attachment; filename="presentation.pdf"',
          'Cache-Control': 'private, no-cache',
        },
      });
    }

    // 23. WebSocket /api/v1/sessions/:id/ws
    const wsMatch = path.match(/^\/api\/v1\/sessions\/([^/]+)\/ws$/);
    if (wsMatch && request.headers.get('Upgrade') === 'websocket') {
      const sessionId = wsMatch[1]!;
      if (!(await hydrateSessionFromDO(env, sessionId))) {
        return errorResponse('Session not found', 404);
      }
      const origin = request.headers.get('Origin');
      const coordinator = getCoordinator(sessionId);

      if (!coordinator.validateOrigin(origin)) {
        return errorResponse('Origin not allowed', 403);
      }

      const authHeader = request.headers.get('Authorization');
      const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
      const wsToken =
        url.searchParams.get('token') ??
        request.headers.get('x-presenter-token') ??
        bearerToken ??
        null;

      // For tests or CF Workers WebSocketPair
      const pair = (globalThis as unknown as { WebSocketPair?: new () => [WebSocket, WebSocket] })
        .WebSocketPair;
      if (pair) {
        const [client, server] = new pair();
        (server as unknown as { accept: () => void }).accept?.();
        asDO(env, sessionId)?.acceptWebSocket?.(server, ['session']);
        coordinator.handleConnection(server, origin, wsToken, env);
        return new Response(null, { status: 101, webSocket: client } as ResponseInit);
      }

      return new Response('WebSocket endpoint ready', { status: 200 });
    }

    return errorResponse(`Not Found: ${method} ${path}`, 404);
  }

  return {
    fetch: (request: Request, env?: WorkerEnv) => handleRequest(request, env),
    authorizeAdmin,
    hydrateSessionFromDO,
    store,
    getCoordinator,
  };
}

export class SessionDurableObject {
  private readonly app: ReturnType<typeof createAgoraWorkerApp>;
  private readonly ready: Promise<PresentationSession | null>;

  constructor(
    ctx: LiveSessionContext,
    private readonly env: WorkerEnv,
  ) {
    const id = ctx.id.name;
    if (!id) throw new Error('Expected a named live session object');
    ctx.storage.sql.exec(LIVE_SESSION_SCHEMA);
    this.app = createAgoraWorkerApp(
      { adminToken: env.ADMIN_TOKEN },
      {
        id,
        state: { storage: ctx.storage },
      },
    );
    this.ready = this.app.hydrateSessionFromDO(env, id);
  }

  async fetch(request: Request): Promise<Response> {
    await this.ready;
    return this.app.fetch(request, this.env);
  }
}

const defaultApp = createAgoraWorkerApp();
const configuredApps = new Map<string, ReturnType<typeof createAgoraWorkerApp>>();

export default {
  async fetch(request: Request, env: WorkerEnv, _ctx?: unknown): Promise<Response> {
    const adminToken = env?.ADMIN_TOKEN;
    let app = defaultApp;
    if (adminToken) {
      let configured = configuredApps.get(adminToken);
      if (!configured) {
        configured = createAgoraWorkerApp({ adminToken });
        configuredApps.set(adminToken, configured);
      }
      app = configured;
    }

    const namespace = env?.SESSION_COORDINATOR;
    if (namespace && 'getByName' in namespace && request.method !== 'OPTIONS') {
      const path = new URL(request.url).pathname;
      const existing =
        /^\/(?:api\/v1\/sessions|presenter|projector|audience)\/(session-\d+-[a-f0-9]{8})(?:\/|$)/.exec(
          path,
        );
      if (existing?.[1]) return namespace.getByName(existing[1]).fetch(request);
      if (request.method === 'POST' && /^\/api\/v1\/presentations\/[^/]+\/sessions$/.test(path)) {
        if (!(await app.authorizeAdmin(request, env))) {
          return errorResponse('Unauthorized: Admin authentication required', 401);
        }
        return namespace.getByName(generateSecureId('session')).fetch(request);
      }
    }
    return app.fetch(request, env);
  },
};
