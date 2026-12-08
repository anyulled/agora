import { execSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type {
  AudienceQuestion,
  AudienceSafeSessionView,
  DeckDocument,
  NavigationRule,
  NavigationSuggestion,
  ParticipantIdentity,
  PollDefinition,
  PollResultsSummary,
  Presentation,
  PresentationSession,
  ReactionCounts,
  SlideMetadata,
  WordCloudAggregate,
} from '@agora/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { AudienceAppController } from '../../apps/audience/src/index';
import worker, {
  type WorkerEnv,
  SessionDurableObject,
  createAgoraWorkerApp,
} from '../../apps/worker/src/index';
import { createLocalCloudflareEnv } from '../../apps/worker/src/cloudflare-emulator';
import { parseGitHubUrl } from '../../apps/worker/src/zip-parser';

const GITHUB_ARCHIVE_HOSTS = new Set(['github.com', 'api.github.com', 'codeload.github.com']);

function isGitHubUrl(input: RequestInfo | URL): boolean {
  const urlStr =
    typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
  try {
    return GITHUB_ARCHIVE_HOSTS.has(new URL(urlStr).hostname);
  } catch {
    return false;
  }
}

it('retains configured Worker state across requests', async () => {
  const token = `local-test-${crypto.randomUUID()}`;
  const env = { ADMIN_TOKEN: token };
  const create = await worker.fetch(
    new Request('http://localhost/api/v1/presentations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
      body: JSON.stringify({ title: 'Local presentation' }),
    }),
    env,
  );
  expect(create.status).toBe(201);
  const presentation = (await create.json()) as Presentation;

  const list = await worker.fetch(new Request('http://localhost/api/v1/presentations'), env);
  expect(list.status).toBe(200);
  expect((await list.json()) as Presentation[]).toEqual([presentation]);
});

describe('Worker HTTP API Integration Tests', () => {
  const adminSecret = 'test-admin-secret-token';
  let app: ReturnType<typeof createAgoraWorkerApp>;

  beforeEach(() => {
    app = createAgoraWorkerApp({ adminToken: adminSecret });
  });

  const adminHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${adminSecret}`,
  };

  it('routes live requests to the same named object and restores sessions after restart', async () => {
    const local = createLocalCloudflareEnv({ adminToken: adminSecret });
    const objects = new Map<string, SessionDurableObject>();
    const env: WorkerEnv = {
      ...local,
      SESSION_COORDINATOR: {
        getByName(id) {
          let object = objects.get(id);
          if (!object) {
            const state = local.SESSION_COORDINATOR.getState(
              local.SESSION_COORDINATOR.idFromName(id),
            );
            object = new SessionDurableObject(state, env);
            objects.set(id, object);
          }
          return object;
        },
      },
    };
    const send = (origin: string, route: string, options?: RequestInit) =>
      worker.fetch(new Request(new URL(route, origin), options), env);
    const adminOrigin = 'https://admin.agora.test';
    const publicOrigin = 'https://agora.test';
    const decks = '/api/v1/presentations';
    const deck = await send(adminOrigin, decks, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ title: 'Durable session test' }),
    });
    expect(deck.status).toBe(201);
    const { id } = (await deck.json()) as Presentation;
    const start = await send(adminOrigin, `${decks}/${id}/sessions`, {
      method: 'POST',
      headers: adminHeaders,
    });
    expect(start.status).toBe(201);
    const session = (await start.json()) as PresentationSession & { presenterToken: string };
    expect([...objects.keys()]).toEqual([session.id]);
    objects.clear();

    const stage = await send(
      publicOrigin,
      `/projector/${session.id}?token=${session.presenterToken}`,
    );
    expect(stage.status).toBe(200);
    expect(await stage.text()).toContain('id="toggle-qa"');
    const state = await send(publicOrigin, `/api/v1/sessions/${session.id}`);
    expect(state.status).toBe(200);
    expect(await state.json()).toMatchObject({ session: { id: session.id, status: 'live' } });
    expect([...objects.keys()]).toEqual([session.id]);
  });

  it('updates, serves and clears public deck slugs without revising the deck', async () => {
    const env = createLocalCloudflareEnv({ adminToken: adminSecret });
    const origin = 'https://api.agora.test';
    const api = `${origin}/api/v1/presentations`;
    const send = (url: string, method: string, body: unknown) =>
      app.fetch(
        new Request(url, { method, headers: adminHeaders, body: JSON.stringify(body) }),
        env,
      );
    const deck = (await (await send(api, 'POST', { title: 'First deck' })).json()) as Presentation;
    const other = (await (await send(api, 'POST', { title: 'Other deck' })).json()) as Presentation;
    const slugUrl = `${api}/${deck.id}/slug`;
    const html = '<html><body>The deck</body></html>';
    await env.ASSETS_BUCKET.put(`presentations/${deck.id}/rev-1/deck/index.html`, html);
    await env.ASSETS_BUCKET.put(
      `presentations/${deck.id}/rev-1/deck/theme.css`,
      'body { color: red }',
    );

    expect((await send(slugUrl, 'PATCH', { slug: 'invalid slug' })).status).toBe(400);
    expect((await send(slugUrl, 'PATCH', { slug: 'first-deck' })).status).toBe(200);
    expect((await send(`${api}/${other.id}/slug`, 'PATCH', { slug: 'first-deck' })).status).toBe(
      409,
    );

    const fresh = createAgoraWorkerApp({ adminToken: adminSecret });
    const get = (url: string) => fresh.fetch(new Request(url), env);
    const saved = (await (await get(`${api}/${deck.id}`)).json()) as Presentation;
    expect(saved).toMatchObject({ slug: 'first-deck', revision: deck.revision });
    const alias = await get(`${origin}/p/first-deck`);
    expect(alias.headers.get('Location')).toBe(`${origin}/p/first-deck/index.html`);
    expect(await (await get(`${origin}/p/first-deck/index.html`)).text()).toContain('The deck');
    expect(await (await get(`${origin}/p/first-deck/theme.css`)).text()).toBe(
      'body { color: red }',
    );

    expect((await send(slugUrl, 'PATCH', { slug: null })).status).toBe(200);
    expect((await get(`${origin}/p/first-deck`)).status).toBe(404);
    expect((await get(`${origin}/deck/${deck.id}/index.html`)).status).toBe(200);
  });

  it('starts polls closed and validates the target slide and options', async () => {
    const origin = 'https://api.agora.test/api/v1';
    const presentationResponse = await app.fetch(
      new Request(`${origin}/presentations`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          title: 'Poll deck',
          slides: [
            { id: 'slide-1', title: 'Vote', horizontalIndex: 0, verticalIndex: 0, order: 0 },
          ],
        }),
      }),
    );
    const presentation = (await presentationResponse.json()) as Presentation;
    const sessionResponse = await app.fetch(
      new Request(`${origin}/presentations/${presentation.id}/sessions`, {
        method: 'POST',
        headers: adminHeaders,
      }),
    );
    const session = (await sessionResponse.json()) as PresentationSession & {
      presenterToken: string;
    };
    const endpoint = `${origin}/sessions/${session.id}/polls`;
    const headers = {
      'Content-Type': 'application/json',
      'x-presenter-token': session.presenterToken,
    };
    const pollBody = {
      slideId: 'slide-1',
      question: 'Ready?',
      type: 'binary',
      options: [
        { id: 'yes', label: 'Yes' },
        { id: 'no', label: 'No' },
      ],
    };

    const wrongSlide = await app.fetch(
      new Request(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({ ...pollBody, slideId: 'missing' }),
      }),
    );
    expect(wrongSlide.status).toBe(400);
    const duplicateOptions = await app.fetch(
      new Request(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          ...pollBody,
          options: [
            { id: 'yes', label: 'Yes' },
            { id: 'yes', label: 'No' },
          ],
        }),
      }),
    );
    expect(duplicateOptions.status).toBe(400);
    const created = await app.fetch(
      new Request(endpoint, { method: 'POST', headers, body: JSON.stringify(pollBody) }),
    );
    expect(created.status).toBe(201);
    const poll = (await created.json()) as PollDefinition;
    expect(poll.status).toBe('draft');

    const joined = await app.fetch(
      new Request(`${origin}/sessions/${session.id}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      }),
    );
    const participant = (await joined.json()) as ParticipantIdentity;
    const vote = await app.fetch(
      new Request(`${endpoint}/${poll.id}/vote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-participant-token': participant.token },
        body: JSON.stringify({ optionId: 'yes' }),
      }),
    );
    expect(vote.status).toBe(400);
  });

  it('performs presentation CRUD, enforces confirmDestroy, and bumps revision on edits', async () => {
    // 1. Create Presentation
    const createRes = await app.fetch(
      new Request('https://api.agora.test/api/v1/presentations', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          title: 'Deep Learning at Scale',
          description: 'A comprehensive architectural overview',
          eventName: 'TechConf 2026',
          endingSlideId: 'slide-conclusion',
          branding: { colors: { primary: '#0055ff' } },
          slides: [
            {
              id: 'slide-intro',
              presentationId: 'p-1',
              title: 'Introduction',
              horizontalIndex: 0,
              verticalIndex: 0,
              order: 0,
            },
            {
              id: 'slide-conclusion',
              presentationId: 'p-1',
              title: 'Conclusion',
              horizontalIndex: 1,
              verticalIndex: 0,
              order: 1,
            },
          ],
        }),
      }),
    );

    expect(createRes.status).toBe(201);
    const pres = (await createRes.json()) as Presentation;
    expect(pres.id).toBeDefined();
    expect(pres.title).toBe('Deep Learning at Scale');
    expect(pres.revision).toBe('rev-1');
    expect(pres.slides?.length).toBe(2);

    // 2. Upload PNG and PDF Assets for rev-1
    const pngUploadRes = await app.fetch(
      new Request(
        `https://api.agora.test/api/v1/presentations/${pres.id}/assets?slideId=slide-intro`,
        {
          method: 'POST',
          headers: adminHeaders,
          body: JSON.stringify({
            kind: 'slide-png',
            slideId: 'slide-intro',
            revision: 'rev-1',
            base64: btoa('fake-png-bytes'),
          }),
        },
      ),
    );
    expect(pngUploadRes.status).toBe(201);

    const pdfUploadRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/presentations/${pres.id}/assets`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          kind: 'deck-pdf',
          revision: 'rev-1',
          base64: btoa('fake-pdf-bytes'),
        }),
      }),
    );
    expect(pdfUploadRes.status).toBe(201);

    // 3. Edit Presentation -> revision bumps to rev-2, invalidating old assets
    const patchRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/presentations/${pres.id}`, {
        method: 'PATCH',
        headers: adminHeaders,
        body: JSON.stringify({
          title: 'Deep Learning at Scale (Updated)',
        }),
      }),
    );
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as Presentation;
    expect(patched.title).toBe('Deep Learning at Scale (Updated)');
    expect(patched.revision).toBe('rev-2');

    // 4. Delete presentation requires confirmation
    const deleteWithoutConfirm = await app.fetch(
      new Request(`https://api.agora.test/api/v1/presentations/${pres.id}`, {
        method: 'DELETE',
        headers: adminHeaders,
      }),
    );
    expect(deleteWithoutConfirm.status).toBe(400);

    const deleteWithConfirm = await app.fetch(
      new Request(`https://api.agora.test/api/v1/presentations/${pres.id}?confirmDestroy=true`, {
        method: 'DELETE',
        headers: adminHeaders,
      }),
    );
    expect(deleteWithConfirm.status).toBe(200);

    const getDeleted = await app.fetch(
      new Request(`https://api.agora.test/api/v1/presentations/${pres.id}`),
    );
    expect(getDeleted.status).toBe(404);
  });

  it('SPEC-017: duplicates presentation with fresh revision and zero sessions/votes', async () => {
    // Create base presentation
    const createRes = await app.fetch(
      new Request('https://api.agora.test/api/v1/presentations', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          title: 'Original Keynote',
          endingSlideId: 'end-slide',
          slides: [
            {
              id: 's1',
              presentationId: 'orig',
              title: 'Slide 1',
              horizontalIndex: 0,
              verticalIndex: 0,
              order: 0,
            },
          ],
        }),
      }),
    );
    const original = (await createRes.json()) as Presentation;

    // Duplicate
    const dupRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/presentations/${original.id}/duplicate`, {
        method: 'POST',
        headers: adminHeaders,
      }),
    );

    expect(dupRes.status).toBe(201);
    const duplicate = (await dupRes.json()) as Presentation;
    expect(duplicate.id).not.toBe(original.id);
    expect(duplicate.title).toContain('Copy');
    expect(duplicate.revision).toBe('rev-1');
    expect(duplicate.slides?.[0]?.presentationId).toBe(duplicate.id);

    // Verify zero sessions for duplicate
    expect(app.store.sessions.size).toBe(0);
    expect(app.store.questions.size).toBe(0);
  });

  it('manages live session, participant join, slide revelation, and download unlocking', async () => {
    // 1. Setup presentation with 3 slides
    const presRes = await app.fetch(
      new Request('https://api.agora.test/api/v1/presentations', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          title: 'Full Lifecycle Deck',
          endingSlideId: 'slide-3-ending',
          slides: [
            {
              id: 'slide-1',
              presentationId: 'deck-1',
              title: 'Slide 1',
              horizontalIndex: 0,
              verticalIndex: 0,
              order: 0,
            },
            {
              id: 'slide-2',
              presentationId: 'deck-1',
              title: 'Slide 2',
              horizontalIndex: 1,
              verticalIndex: 0,
              order: 1,
            },
            {
              id: 'slide-3-ending',
              presentationId: 'deck-1',
              title: 'Ending Slide',
              horizontalIndex: 2,
              verticalIndex: 0,
              order: 2,
            },
          ],
        }),
      }),
    );
    const presentation = (await presRes.json()) as Presentation;

    // Upload PNG for slide-1 and PDF for current revision
    await app.fetch(
      new Request(
        `https://api.agora.test/api/v1/presentations/${presentation.id}/assets?slideId=slide-1`,
        {
          method: 'POST',
          headers: adminHeaders,
          body: JSON.stringify({
            kind: 'slide-png',
            slideId: 'slide-1',
            revision: presentation.revision,
            base64: btoa('png-1-data'),
          }),
        },
      ),
    );

    await app.fetch(
      new Request(`https://api.agora.test/api/v1/presentations/${presentation.id}/assets`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          kind: 'deck-pdf',
          revision: presentation.revision,
          base64: btoa('pdf-deck-data'),
        }),
      }),
    );

    // 2. Start session
    const sessionRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/presentations/${presentation.id}/sessions`, {
        method: 'POST',
        headers: adminHeaders,
      }),
    );
    expect(sessionRes.status).toBe(201);
    const sessionPayload = (await sessionRes.json()) as PresentationSession & {
      presenterToken: string;
    };
    const sessionId = sessionPayload.id;
    const presenterToken = sessionPayload.presenterToken;

    expect(sessionPayload.currentSlideId).toBe('slide-1');
    expect(sessionPayload.revealedSlideIds).toEqual(['slide-1']);
    expect(sessionPayload.pdfDownloadUnlocked).toBe(false);

    // 3. Attendee anonymous join
    const joinRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${sessionId}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: 'Alice' }),
      }),
    );
    expect(joinRes.status).toBe(201);
    const attendee = (await joinRes.json()) as ParticipantIdentity;
    expect(attendee.token).toBeDefined();

    // 4. Check audience safe view
    const viewRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${sessionId}`),
    );
    expect(viewRes.status).toBe(200);
    const view = (await viewRes.json()) as AudienceSafeSessionView;
    expect(view.session.id).toBe(sessionId);
    expect(view.availablePngSlideIds).toEqual(['slide-1']);
    expect(view.pdfAvailable).toBe(true);

    // 5. Download revealed PNG -> 200
    const pngRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${sessionId}/slides/slide-1/download`),
    );
    expect(pngRes.status).toBe(200);
    expect(pngRes.headers.get('Content-Type')).toBe('image/png');

    // 6. Attempt download of unrevealed slide-2 PNG -> 403 Forbidden
    const unrevealedPng = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${sessionId}/slides/slide-2/download`),
    );
    expect(unrevealedPng.status).toBe(403);

    // 7. Attempt full PDF download before ending slide -> 403 Forbidden
    const lockedPdf = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${sessionId}/download`),
    );
    expect(lockedPdf.status).toBe(403);

    // 8. Presenter navigates to ending slide: unlocks PDF without completing session
    const slideNavRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${sessionId}/slide`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${presenterToken}`,
        },
        body: JSON.stringify({ slideId: 'slide-3-ending' }),
      }),
    );
    expect(slideNavRes.status).toBe(200);
    const navSession = (await slideNavRes.json()) as PresentationSession;
    expect(navSession.currentSlideId).toBe('slide-3-ending');
    expect(navSession.pdfDownloadUnlocked).toBe(true);
    expect(navSession.status).toBe('live'); // Visiting ending slide does NOT complete session!

    // 9. Full PDF download now unlocked -> 200
    const unlockedPdf = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${sessionId}/download`),
    );
    expect(unlockedPdf.status).toBe(200);
    expect(unlockedPdf.headers.get('Content-Type')).toBe('application/pdf');

    // 10. Presenter explicitly completes session
    const completeRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${sessionId}/complete`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${presenterToken}` },
      }),
    );
    expect(completeRes.status).toBe(200);
    const completedSession = (await completeRes.json()) as PresentationSession;
    expect(completedSession.status).toBe('completed');
    expect(completedSession.completedAt).toBeDefined();
  });

  it('redirects legacy presenter links and keeps controls off the public projector', async () => {
    const presentationId = 'presenter-deck';
    const sessionId = 'presenter-session';
    const presenterToken = 'presenter-token';
    const slides = [
      {
        id: 'slide-intro',
        presentationId,
        title: 'Opening Slide',
        horizontalIndex: 0,
        verticalIndex: 0,
        order: 0,
      },
      {
        id: 'slide-overview',
        presentationId,
        title: 'Overview',
        horizontalIndex: 1,
        verticalIndex: 0,
        order: 1,
      },
      {
        id: 'slide-detail',
        presentationId,
        title: 'Deep Detail',
        horizontalIndex: 1,
        verticalIndex: 1,
        order: 2,
      },
    ];
    app.store.presentations.set(presentationId, {
      id: presentationId,
      title: 'Presenter Console Deck',
      revision: 'rev-1',
      status: 'published',
      endingSlideId: 'slide-detail',
      branding: { colors: {} },
      slides,
    });
    app.store.slides.set(presentationId, slides);
    app.store.assets.set(presentationId, []);
    app.store.sessions.set(sessionId, {
      id: sessionId,
      presentationId,
      presentationRevision: 'rev-1',
      status: 'live',
      currentSlideId: 'slide-intro',
      revealedSlideIds: ['slide-intro'],
      pdfDownloadUnlocked: false,
      connectedParticipants: 1,
    });
    app.store.presenterTokens.set(sessionId, presenterToken);
    app.store.questions.set(sessionId, [
      {
        id: 'question-1',
        sessionId,
        slideId: 'slide-intro',
        participantId: 'attendee-1',
        content: 'Can we show the architecture breakdown next?',
        status: 'pending',
        upvotes: 0,
        createdAt: new Date().toISOString(),
      },
    ]);
    app.store.reactions.set(
      sessionId,
      new Map([['slide-intro', { '👍': 1, '🤔': 0, '❤️': 0, '😴': 0 }]]),
    );

    const unauthorizedPresenter = await app.fetch(
      new Request(`https://api.agora.test/presenter/${sessionId}?fragment=1`),
    );
    expect(unauthorizedPresenter.status).toBe(403);

    const presenterShell = await app.fetch(
      new Request(
        `https://api.agora.test/presenter/${sessionId}?token=${encodeURIComponent(presenterToken)}`,
      ),
    );
    expect(presenterShell.status).toBe(302);
    const stageUrl = presenterShell.headers.get('Location')!;
    expect(stageUrl).toBe(
      `https://api.agora.test/projector/${sessionId}?token=${encodeURIComponent(presenterToken)}`,
    );
    const stage = await app.fetch(new Request(stageUrl));
    expect(stage.status).toBe(200);
    expect(stage.headers.get('Cache-Control')).toBe('no-store');
    const stageHtml = await stage.text();
    expect(stageHtml).toContain('id="stage-fallback"');
    expect(stageHtml).toContain('id="qa-panel" aria-labelledby="qa-heading" hidden');
    expect(stageHtml).toContain('id="join-panel" aria-labelledby="join-heading" hidden');
    expect(stageHtml).toContain('aria-controls="qa-panel" aria-keyshortcuts="Q"');
    expect(stageHtml).toContain('aria-controls="join-panel" aria-keyshortcuts="J"');
    expect(stageHtml).toContain(
      'aria-label="Q&amp;A" title="Q&amp;A"><span aria-hidden="true">❔</span>',
    );
    expect(stageHtml).toContain(
      'aria-label="Join QR" title="Join QR"><span aria-hidden="true">👥</span>',
    );
    expect(stageHtml).not.toContain('<kbd>');
    expect(stageHtml).toContain('id="end-session" aria-label="End session"');
    expect(stageHtml).not.toContain('Can we show the architecture breakdown next?');
    expect(stageHtml).not.toContain('presenter-interactions-panel');
    const invalidStage = await app.fetch(
      new Request(`https://api.agora.test/projector/${sessionId}?token=invalid`),
    );
    expect(invalidStage.status).toBe(403);

    const projectorShell = await app.fetch(
      new Request(`https://api.agora.test/projector/${sessionId}`),
    );
    expect(projectorShell.status).toBe(200);
    const projectorShellHtml = await projectorShell.text();
    expect(projectorShellHtml).toContain('Agora Projector View');
    expect(projectorShellHtml).not.toContain('id="toggle-qa"');

    const projectorFragment = await app.fetch(
      new Request(`https://api.agora.test/projector/${sessionId}?fragment=1`),
    );
    expect(projectorFragment.status).toBe(200);
    const projectorHtml = await projectorFragment.text();
    expect(projectorHtml).toContain('Opening Slide');
    expect(projectorHtml).not.toContain('Attendees');
    expect(projectorHtml).not.toContain('data-action="nav-right"');
    expect(projectorHtml).not.toContain('metrics-hud');
    expect(projectorHtml).not.toContain('Complete Session');
  });

  it('serves lightweight accessible HTML shells for landing, admin, and audience companion with security headers', async () => {
    // 1. GET / - Landing & Join page
    const landingRes = await app.fetch(new Request('https://api.agora.test/'));
    expect(landingRes.status).toBe(200);
    expect(landingRes.headers.get('Content-Type')).toContain('text/html');
    expect(landingRes.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(landingRes.headers.get('X-Frame-Options')).toBe('SAMEORIGIN');
    expect(landingRes.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    const landingHtml = await landingRes.text();
    expect(landingHtml).toContain('Agora — Interactive Presentations');
    expect(landingHtml).toContain('Join a Live Session');
    expect(landingHtml).toContain('id="session-code-input"');
    expect(landingHtml).toContain('href="https://admin.agora-room.dev/admin">Admin login');
    expect(landingHtml).toContain('Ask questions, send reactions, and vote');
    const localHome = await app.fetch(new Request('http://localhost:8787/'));
    expect(await localHome.text()).toContain('href="/admin">Admin login');

    // 2. GET /admin - Admin presentation management dashboard
    const adminRes = await app.fetch(new Request('https://api.agora.test/admin'));
    expect(adminRes.status).toBe(200);
    expect(adminRes.headers.get('Content-Type')).toContain('text/html');
    expect(adminRes.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(adminRes.headers.get('X-Frame-Options')).toBe('SAMEORIGIN');
    expect(adminRes.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    const adminHtml = await adminRes.text();
    expect(adminHtml).toContain('Agora Admin Console');
    expect(adminHtml).toContain('Admin Authentication');
    expect(adminHtml).toContain('id="admin-token"');
    expect(adminHtml).toContain('Upload Reveal.js Deck');
    expect(adminHtml).toContain('Import / Sync from GitHub');
    expect(adminHtml).not.toContain('id="create-pres-form"');
    expect(adminHtml).toContain('getActiveAdminToken');
    expect(adminHtml).toContain('scrollIntoView');
    expect(adminHtml).toContain('id="presentations-list"');

    // 3. GET /audience/:sessionId - Mobile audience companion
    const notFoundRes = await app.fetch(
      new Request('https://api.agora.test/audience/missing-session-xyz'),
    );
    expect(notFoundRes.status).toBe(404);
    expect(notFoundRes.headers.get('Content-Type')).toContain('text/html');
    const notFoundHtml = await notFoundRes.text();
    expect(notFoundHtml).toContain('<h1>Session not found</h1>');
    expect(notFoundHtml).toContain('<a href="/">Join a live session</a>');

    const missingSessionApi = await app.fetch(
      new Request('https://api.agora.test/api/v1/sessions/missing-session-xyz'),
    );
    expect(missingSessionApi.status).toBe(404);
    expect(await missingSessionApi.json()).toEqual({ error: 'Session not found' });

    const testPresId = 'aud-deck-test';
    const testSessionId = 'aud-sess-test';
    const testSlides = [
      {
        id: 's1',
        presentationId: testPresId,
        title: 'Audience Intro',
        horizontalIndex: 0,
        verticalIndex: 0,
        order: 0,
      },
    ];
    app.store.presentations.set(testPresId, {
      id: testPresId,
      title: 'Audience Deck',
      revision: 'rev-1',
      status: 'published',
      endingSlideId: 's1',
      branding: { colors: {} },
      slides: testSlides,
    });
    app.store.slides.set(testPresId, testSlides);
    app.store.sessions.set(testSessionId, {
      id: testSessionId,
      presentationId: testPresId,
      presentationRevision: 'rev-1',
      status: 'live',
      currentSlideId: 's1',
      revealedSlideIds: ['s1'],
      pdfDownloadUnlocked: false,
      connectedParticipants: 0,
    });

    const audienceRes = await app.fetch(
      new Request(`https://api.agora.test/audience/${testSessionId}`),
    );
    expect(audienceRes.status).toBe(200);
    expect(audienceRes.headers.get('Content-Type')).toContain('text/html');
    expect(audienceRes.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(audienceRes.headers.get('X-Frame-Options')).toBe('SAMEORIGIN');
    expect(audienceRes.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    const audienceHtml = await audienceRes.text();
    expect(audienceHtml).toContain('Agora Audience Companion');
    expect(audienceHtml).toContain('Join Live Session');
    expect(audienceHtml).toContain('Send Reaction');
    expect(audienceHtml).toContain('Active Polls');
    expect(audienceHtml).toContain('Ask a Question');
    expect(audienceHtml).toContain(testSessionId);
  });

  it('manages Q&A, idempotent upvote toggling, and presenter status updates', async () => {
    // Create presentation and session
    const presRes = await app.fetch(
      new Request('https://api.agora.test/api/v1/presentations', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          title: 'Q&A Deck',
          endingSlideId: 'end',
          slides: [
            {
              id: 's1',
              presentationId: 'p',
              title: 'Slide 1',
              horizontalIndex: 0,
              verticalIndex: 0,
              order: 0,
            },
          ],
        }),
      }),
    );
    const pres = (await presRes.json()) as Presentation;

    const sRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/presentations/${pres.id}/sessions`, {
        method: 'POST',
        headers: adminHeaders,
      }),
    );
    const session = (await sRes.json()) as PresentationSession & {
      presenterToken: string;
    };

    // Attendee joins
    const joinRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: 'Bob' }),
      }),
    );
    const attendee = (await joinRes.json()) as ParticipantIdentity;

    // Submit Question
    const qRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/questions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${attendee.token}`,
        },
        body: JSON.stringify({
          slideId: 's1',
          content: 'What is the performance target for Agora?',
        }),
      }),
    );
    expect(qRes.status).toBe(201);
    const q = (await qRes.json()) as AudienceQuestion;
    expect(q.id).toBeDefined();
    expect(q.upvotes).toBe(0);

    // Upvote (1st time -> upvotes: 1)
    const upvote1 = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/questions/${q.id}/upvote`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${attendee.token}` },
      }),
    );
    expect(upvote1.status).toBe(200);
    const upvoteData1 = (await upvote1.json()) as AudienceQuestion & {
      userUpvoted: boolean;
    };
    expect(upvoteData1.upvotes).toBe(1);
    expect(upvoteData1.userUpvoted).toBe(true);

    // Upvote again (2nd time -> toggle off -> upvotes: 0)
    const upvote2 = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/questions/${q.id}/upvote`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${attendee.token}` },
      }),
    );
    expect(upvote2.status).toBe(200);
    const upvoteData2 = (await upvote2.json()) as AudienceQuestion & {
      userUpvoted: boolean;
    };
    expect(upvoteData2.upvotes).toBe(0);
    expect(upvoteData2.userUpvoted).toBe(false);

    // Presenter updates status to answered
    const patchQ = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/questions/${q.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.presenterToken}`,
        },
        body: JSON.stringify({ status: 'answered' }),
      }),
    );
    expect(patchQ.status).toBe(200);
    const updatedQ = (await patchQ.json()) as AudienceQuestion;
    expect(updatedQ.status).toBe('answered');
  });

  it('manages polls, voting, adaptive navigation suggestions, and word clouds', async () => {
    // 1. Setup presentation with adaptive navigation rule
    const presRes = await app.fetch(
      new Request('https://api.agora.test/api/v1/presentations', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          title: 'Adaptive Deck',
          endingSlideId: 'end',
          slides: [
            {
              id: 'slide-poll',
              presentationId: 'p',
              title: 'Poll Slide',
              horizontalIndex: 0,
              verticalIndex: 0,
              order: 0,
            },
            {
              id: 'slide-advanced',
              presentationId: 'p',
              title: 'Advanced Architecture',
              horizontalIndex: 1,
              verticalIndex: 1,
              order: 1,
            },
          ],
        }),
      }),
    );
    const pres = (await presRes.json()) as Presentation;

    const sRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/presentations/${pres.id}/sessions`, {
        method: 'POST',
        headers: adminHeaders,
      }),
    );
    const session = (await sRes.json()) as PresentationSession & {
      presenterToken: string;
    };

    const presenterSocketMessages: string[] = [];
    const audienceSocketMessages: string[] = [];
    const coordinator = app.getCoordinator(session.id);
    const presenterSocket = {
      readyState: WebSocket.OPEN,
      send: (message: string) => presenterSocketMessages.push(message),
      close: () => {},
    } as unknown as WebSocket;
    const audienceSocket = {
      readyState: WebSocket.OPEN,
      send: (message: string) => audienceSocketMessages.push(message),
      close: () => {},
    } as unknown as WebSocket;
    coordinator.handleConnection(presenterSocket, 'https://agora.test', session.presenterToken);

    // 2. Presenter opens poll
    const pollRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/polls`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.presenterToken}`,
        },
        body: JSON.stringify({
          slideId: 'slide-poll',
          question: 'Should we dive into Advanced Architecture?',
          type: 'single',
          status: 'open',
          options: [
            { id: 'opt-yes', label: 'Yes, show advanced' },
            { id: 'opt-no', label: 'No, keep it high level' },
          ],
        }),
      }),
    );
    expect(pollRes.status).toBe(201);
    const poll = (await pollRes.json()) as PollDefinition;

    // Configure the branch through presentation settings. The API validates the
    // stable IDs and requires coordinates to match the destination slide.
    const ruleRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/presentations/${pres.id}/navigation-rules`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          sourceSlideId: 'slide-poll',
          pollId: poll.id,
          optionId: 'opt-yes',
          minVoteThreshold: 1,
          targetSlideId: 'slide-advanced',
          targetHorizontalIndex: 1,
          targetVerticalIndex: 1,
        }),
      }),
    );
    expect(ruleRes.status).toBe(201);

    // 3. Attendee joins and votes
    const joinRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: 'Charlie' }),
      }),
    );
    const attendee = (await joinRes.json()) as ParticipantIdentity;
    coordinator.handleConnection(audienceSocket, 'https://agora.test', attendee.token);

    const voteRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/polls/${poll.id}/vote`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${attendee.token}`,
        },
        body: JSON.stringify({ optionId: 'opt-yes' }),
      }),
    );
    expect(voteRes.status).toBe(200);
    const voteData = (await voteRes.json()) as { summary: PollResultsSummary };
    expect(voteData.summary.countsByOptionId['opt-yes']).toBe(1);

    // Poll closure, rather than an individual vote, evaluates rules and sends
    // the presenter's explicitly-confirmable suggestion.
    const closeRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/polls/${poll.id}/close`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.presenterToken}` },
      }),
    );
    expect(closeRes.status).toBe(200);
    const closedPoll = (await closeRes.json()) as PollDefinition & {
      suggestions: NavigationSuggestion[];
    };
    expect(closedPoll.suggestions).toHaveLength(1);
    expect(closedPoll.suggestions[0]?.targetSlideId).toBe('slide-advanced');
    expect(closedPoll.suggestions[0]?.targetHorizontalIndex).toBe(1);
    expect(presenterSocketMessages.map((message) => JSON.parse(message).type)).toContain(
      'navigation.suggested',
    );
    expect(audienceSocketMessages.map((message) => JSON.parse(message).type)).not.toContain(
      'navigation.suggested',
    );

    const listedRules = await app.fetch(
      new Request(`https://api.agora.test/api/v1/presentations/${pres.id}/navigation-rules`, {
        headers: adminHeaders,
      }),
    );
    expect(listedRules.status).toBe(200);
    expect((await listedRules.json()) as NavigationRule[]).toHaveLength(1);

    // 4. Word cloud prompt and submission
    const wcRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/wordclouds`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.presenterToken}`,
        },
        body: JSON.stringify({
          slideId: 'slide-poll',
          prompt: 'Describe your favorite feature in one word',
        }),
      }),
    );
    expect(wcRes.status).toBe(201);
    const wcPrompt = (await wcRes.json()) as { id: string };

    const wcSubRes = await app.fetch(
      new Request(
        `https://api.agora.test/api/v1/sessions/${session.id}/wordclouds/${wcPrompt.id}/submit`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${attendee.token}`,
          },
          body: JSON.stringify({ term: '  Real-Time!  ' }),
        },
      ),
    );
    expect(wcSubRes.status).toBe(200);
    const wcAggregate = (await wcSubRes.json()) as WordCloudAggregate;
    expect(wcAggregate.totalSubmissions).toBe(1);
    expect(wcAggregate.terms[0]?.term).toBe('realtime');
    expect(wcAggregate.terms[0]?.count).toBe(1);
  });

  it('SPEC-003 / SPEC-003b: presenter WebSocket slide.changed synchronization, backward navigation revealed preservation, and unauthorized dispatch rejection', async () => {
    const presRes = await app.fetch(
      new Request('https://api.agora.test/api/v1/presentations', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          title: 'Reveal WS Sync Deck',
          endingSlideId: 'slide-2',
          slides: [
            {
              id: 'slide-0',
              presentationId: 'p-ws',
              title: 'Intro',
              horizontalIndex: 0,
              verticalIndex: 0,
              order: 0,
            },
            {
              id: 'slide-1-1',
              presentationId: 'p-ws',
              title: 'Vertical Detail',
              horizontalIndex: 1,
              verticalIndex: 1,
              order: 1,
            },
            {
              id: 'slide-2',
              presentationId: 'p-ws',
              title: 'Conclusion',
              horizontalIndex: 2,
              verticalIndex: 0,
              order: 2,
            },
          ],
        }),
      }),
    );
    const pres = (await presRes.json()) as Presentation;

    const sessRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/presentations/${pres.id}/sessions`, {
        method: 'POST',
        headers: adminHeaders,
      }),
    );
    const session = (await sessRes.json()) as PresentationSession & { presenterToken: string };

    const coordinator = app.getCoordinator(session.id);

    const presenterReceived: string[] = [];
    const presenterWs = {
      readyState: WebSocket.OPEN,
      send: (msg: string) => presenterReceived.push(msg),
      close: () => {},
    } as unknown as WebSocket;

    const audienceReceived: string[] = [];
    const audienceWs = {
      readyState: WebSocket.OPEN,
      send: (msg: string) => audienceReceived.push(msg),
      close: () => {},
    } as unknown as WebSocket;

    // 1. Handshake: both presenter and audience receive initial session.state snapshot
    expect(
      coordinator.handleConnection(presenterWs, 'https://agora.test', session.presenterToken),
    ).toBe(true);
    expect(coordinator.handleConnection(audienceWs, 'https://agora.test', null)).toBe(true);
    expect(presenterReceived.length).toBe(1);
    expect(JSON.parse(presenterReceived[0]!).type).toBe('session.state');

    // 2. Reject unauthenticated/audience navigation dispatch attempt
    const unauthOk = coordinator.handleMessage(
      audienceWs,
      JSON.stringify({
        type: 'slide.changed',
        sessionId: session.id,
        payload: {
          slideId: 'slide-2',
          horizontalIndex: 2,
          verticalIndex: 0,
          timestamp: new Date().toISOString(),
        },
      }),
    );
    expect(unauthOk).toBe(false);
    expect(app.store.sessions.get(session.id)?.currentSlideId).toBe('slide-0');
    const lastAudienceMsg = JSON.parse(audienceReceived[audienceReceived.length - 1]!);
    expect(lastAudienceMsg.type).toBe('error');
    expect(lastAudienceMsg.payload.code).toBe('UNAUTHORIZED_NAVIGATION');

    // 3. Authorized presenter dispatches forward 2D navigation -> p95 < 500ms
    const t0 = performance.now();
    const forwardOk = coordinator.handleMessage(
      presenterWs,
      JSON.stringify({
        id: 'evt-nav-forward',
        type: 'slide.changed',
        sessionId: session.id,
        payload: {
          slideId: 'slide-1-1',
          horizontalIndex: 1,
          verticalIndex: 1,
          timestamp: new Date().toISOString(),
        },
      }),
    );
    const latencyMs = performance.now() - t0;
    expect(forwardOk).toBe(true);
    expect(latencyMs).toBeLessThan(500);
    expect(app.store.sessions.get(session.id)?.currentSlideId).toBe('slide-1-1');
    expect(app.store.sessions.get(session.id)?.revealedSlideIds).toEqual(['slide-0', 'slide-1-1']);

    // 4. Backward navigation maintains previously revealed slide status on the server
    const backwardOk = coordinator.handleMessage(
      presenterWs,
      JSON.stringify({
        id: 'evt-nav-backward',
        type: 'slide.changed',
        sessionId: session.id,
        payload: {
          slideId: 'slide-0',
          horizontalIndex: 0,
          verticalIndex: 0,
          timestamp: new Date().toISOString(),
        },
      }),
    );
    expect(backwardOk).toBe(true);
    expect(app.store.sessions.get(session.id)?.currentSlideId).toBe('slide-0');
    expect(app.store.sessions.get(session.id)?.revealedSlideIds).toEqual(['slide-0', 'slide-1-1']);
  });

  it('synchronizes AudienceAppController in Follow mode with presenter navigation via WebSocket (SPEC-004)', async () => {
    // 1. Create presentation and session
    const presRes = await app.fetch(
      new Request('https://api.agora.test/api/v1/presentations', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          title: 'Realtime Follow Deck',
          endingSlideId: 'slide-end',
          slides: [
            {
              id: 'slide-1',
              presentationId: 'p-follow',
              title: 'Intro',
              horizontalIndex: 0,
              verticalIndex: 0,
              order: 0,
            },
            {
              id: 'slide-2',
              presentationId: 'p-follow',
              title: 'Deep Dive',
              horizontalIndex: 1,
              verticalIndex: 0,
              order: 1,
            },
            {
              id: 'slide-end',
              presentationId: 'p-follow',
              title: 'Summary',
              horizontalIndex: 2,
              verticalIndex: 0,
              order: 2,
            },
          ],
        }),
      }),
    );
    const pres = (await presRes.json()) as Presentation;

    const sessRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/presentations/${pres.id}/sessions`, {
        method: 'POST',
        headers: adminHeaders,
      }),
    );
    const session = (await sessRes.json()) as PresentationSession & { presenterToken: string };
    const coordinator = app.getCoordinator(session.id);

    // 2. Initial audience fetch
    const audienceSafeRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}`),
    );
    const initialView = (await audienceSafeRes.json()) as AudienceSafeSessionView;

    const audience = new AudienceAppController(session.id);
    audience.syncSessionView(initialView);

    expect(audience.isFollowing()).toBe(true);
    expect(audience.getActiveSlide()?.id).toBe('slide-1');
    expect(audience.getViewModel().positionIndicator).toBe('Slide 1 of 3');

    // 3. Connect presenter socket and audience socket to coordinator
    const presenterWs = {
      readyState: WebSocket.OPEN,
      send: () => {},
      close: () => {},
    } as unknown as WebSocket;

    const audienceWs = {
      readyState: WebSocket.OPEN,
      send: (rawMsg: string) => {
        audience.handleMessage(rawMsg);
      },
      close: () => {},
    } as unknown as WebSocket;

    coordinator.handleConnection(presenterWs, 'https://agora.test', session.presenterToken);
    coordinator.handleConnection(audienceWs, 'https://agora.test', null);

    // 4. Presenter navigates forward to slide-2
    coordinator.handleMessage(
      presenterWs,
      JSON.stringify({
        id: 'evt-nav-2',
        type: 'slide.changed',
        sessionId: session.id,
        payload: {
          slideId: 'slide-2',
          horizontalIndex: 1,
          verticalIndex: 0,
          timestamp: new Date().toISOString(),
        },
      }),
    );

    // Audience automatically followed speaker in real time
    expect(audience.getActiveSlide()?.id).toBe('slide-2');
    expect(audience.getActiveSlide()?.title).toBe('Deep Dive');
    expect(audience.getViewModel().positionIndicator).toBe('Slide 2 of 3');
  });

  it('manages Solo mode browsing, locks skipped slides, authorizes revealed slide APIs, and snaps back to Follow (SPEC-005)', async () => {
    // 1. Setup presentation with 4 slides
    const presRes = await app.fetch(
      new Request('https://api.agora.test/api/v1/presentations', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          title: 'Solo Mode Verification Deck',
          endingSlideId: 's-conclusion',
          slides: [
            {
              id: 's-intro',
              presentationId: 'p-solo',
              title: 'Introduction',
              horizontalIndex: 0,
              verticalIndex: 0,
              order: 0,
            },
            {
              id: 's-architecture',
              presentationId: 'p-solo',
              title: 'Architecture Overview',
              horizontalIndex: 1,
              verticalIndex: 0,
              order: 1,
            },
            {
              id: 's-skipped',
              presentationId: 'p-solo',
              title: 'Skipped Feature Branch',
              horizontalIndex: 2,
              verticalIndex: 0,
              order: 2,
            },
            {
              id: 's-conclusion',
              presentationId: 'p-solo',
              title: 'Conclusion',
              horizontalIndex: 3,
              verticalIndex: 0,
              order: 3,
            },
          ],
        }),
      }),
    );
    const pres = (await presRes.json()) as Presentation;

    // Upload PNG assets for s-intro and s-architecture
    await app.fetch(
      new Request(`https://api.agora.test/api/v1/presentations/${pres.id}/assets?slideId=s-intro`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          kind: 'slide-png',
          slideId: 's-intro',
          revision: pres.revision,
          base64: btoa('png-intro-bytes'),
        }),
      }),
    );

    // 2. Start session
    const sessRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/presentations/${pres.id}/sessions`, {
        method: 'POST',
        headers: adminHeaders,
      }),
    );
    const session = (await sessRes.json()) as PresentationSession & { presenterToken: string };
    const coordinator = app.getCoordinator(session.id);

    // 3. Attendee joins anonymously
    const joinRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: 'SoloExplorer' }),
      }),
    );
    const attendee = (await joinRes.json()) as ParticipantIdentity;

    // 4. Presenter moves to s-architecture
    coordinator.handleMessage(
      {} as WebSocket,
      JSON.stringify({
        id: 'evt-to-arch',
        type: 'slide.changed',
        sessionId: session.id,
        payload: {
          slideId: 's-architecture',
          horizontalIndex: 1,
          verticalIndex: 0,
          timestamp: new Date().toISOString(),
        },
      }),
      session.presenterToken,
    );

    // 5. Presenter skips s-skipped and moves directly to s-conclusion
    coordinator.handleMessage(
      {} as WebSocket,
      JSON.stringify({
        id: 'evt-to-conclusion',
        type: 'slide.changed',
        sessionId: session.id,
        payload: {
          slideId: 's-conclusion',
          horizontalIndex: 3,
          verticalIndex: 0,
          timestamp: new Date().toISOString(),
        },
      }),
      session.presenterToken,
    );

    // 6. Presenter backtracks to s-architecture
    coordinator.handleMessage(
      {} as WebSocket,
      JSON.stringify({
        id: 'evt-backtrack',
        type: 'slide.changed',
        sessionId: session.id,
        payload: {
          slideId: 's-architecture',
          horizontalIndex: 1,
          verticalIndex: 0,
          timestamp: new Date().toISOString(),
        },
      }),
      session.presenterToken,
    );

    const liveSessionState = app.store.sessions.get(session.id)!;
    expect(liveSessionState.currentSlideId).toBe('s-architecture');
    // s-conclusion remains in revealedSlideIds even after backtracking!
    expect(liveSessionState.revealedSlideIds).toContain('s-intro');
    expect(liveSessionState.revealedSlideIds).toContain('s-architecture');
    expect(liveSessionState.revealedSlideIds).toContain('s-conclusion');
    // s-skipped was never visited, so it is strictly absent
    expect(liveSessionState.revealedSlideIds).not.toContain('s-skipped');

    // 7. Attendee client setup
    const safeViewRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}`),
    );
    const safeView = (await safeViewRes.json()) as AudienceSafeSessionView;
    const audienceClient = new AudienceAppController(session.id, attendee);
    audienceClient.syncSessionView(safeView);

    // In Follow mode, tracks speaker
    expect(audienceClient.isFollowing()).toBe(true);
    expect(audienceClient.getActiveSlideId()).toBe('s-architecture');

    // Toggle to Solo mode
    audienceClient.setMode('solo');
    expect(audienceClient.getMode()).toBe('solo');
    expect(audienceClient.isFollowing()).toBe(false);

    // Solo previous goes to s-intro
    expect(audienceClient.canNavigateSoloPrev()).toBe(true);
    audienceClient.soloPrevious();
    expect(audienceClient.getActiveSlideId()).toBe('s-intro');

    // Solo next goes to s-architecture and then s-conclusion, skipping s-skipped completely
    expect(audienceClient.canNavigateSoloNext()).toBe(true);
    audienceClient.soloNext();
    expect(audienceClient.getActiveSlideId()).toBe('s-architecture');
    audienceClient.soloNext();
    expect(audienceClient.getActiveSlideId()).toBe('s-conclusion');
    expect(audienceClient.canNavigateSoloNext()).toBe(false);

    // 8. Server-side authoritative validation: revealed slides succeed, unrevealed slide fails
    // Valid slide detail
    const revealedSlideRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/slides/s-intro`),
    );
    expect(revealedSlideRes.status).toBe(200);

    // Valid PNG download for revealed slide
    const revealedPngRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/slides/s-intro/download`),
    );
    expect(revealedPngRes.status).toBe(200);

    // Valid question submission on revealed slide
    const questionRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/questions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${attendee.token}`,
        },
        body: JSON.stringify({
          slideId: 's-intro',
          content: 'Does Solo mode work on intro slides?',
        }),
      }),
    );
    expect(questionRes.status).toBe(201);

    // Valid reaction on revealed slide
    const reactionRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/reactions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${attendee.token}`,
        },
        body: JSON.stringify({
          slideId: 's-intro',
          reaction: '❤️',
        }),
      }),
    );
    expect(reactionRes.status).toBe(200);

    // Attempting access/download/question/reaction on unrevealed s-skipped returns 403 Forbidden
    const unrevealedDetailRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/slides/s-skipped`),
    );
    expect(unrevealedDetailRes.status).toBe(403);

    const unrevealedPngRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/slides/s-skipped/download`),
    );
    expect(unrevealedPngRes.status).toBe(403);

    const unrevealedQuestionRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/questions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${attendee.token}`,
        },
        body: JSON.stringify({
          slideId: 's-skipped',
          content: 'Can I ask about a locked slide?',
        }),
      }),
    );
    expect(unrevealedQuestionRes.status).toBe(403);

    const unrevealedReactionRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/reactions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${attendee.token}`,
        },
        body: JSON.stringify({
          slideId: 's-skipped',
          reaction: '🤔',
        }),
      }),
    );
    expect(unrevealedReactionRes.status).toBe(403);

    // 9. Toggling back to Follow immediately snaps to the speaker's current slide (s-architecture)
    audienceClient.setMode('follow');
    expect(audienceClient.isFollowing()).toBe(true);
    expect(audienceClient.getActiveSlideId()).toBe('s-architecture');

    // 10. Confirm speaker and session remain unaffected
    expect(app.store.sessions.get(session.id)?.currentSlideId).toBe('s-architecture');
  });

  it('implements SPEC-006 Slide-scoped questions with whole-slide scoping, sanitization, rate limits, and presenter moderation', async () => {
    // 1. Create Presentation & Live Session
    const presRes = await app.fetch(
      new Request('https://api.agora.test/api/v1/presentations', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          title: 'Clean Architecture in TypeScript',
          endingSlideId: 's-end',
          slides: [
            {
              id: 's-intro',
              presentationId: 'p-qa',
              title: 'Intro',
              horizontalIndex: 0,
              verticalIndex: 0,
              order: 0,
            },
            {
              id: 's-clean',
              presentationId: 'p-qa',
              title: 'Clean Architecture',
              horizontalIndex: 1,
              verticalIndex: 0,
              order: 1,
            },
            {
              id: 's-end',
              presentationId: 'p-qa',
              title: 'Conclusion',
              horizontalIndex: 2,
              verticalIndex: 0,
              order: 2,
            },
          ],
        }),
      }),
    );
    expect(presRes.status).toBe(201);
    const pres = (await presRes.json()) as Presentation;

    const sessionRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/presentations/${pres.id}/sessions`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ status: 'live' }),
      }),
    );
    expect(sessionRes.status).toBe(201);
    const session = (await sessionRes.json()) as PresentationSession & { presenterToken: string };

    // 2. Join Participants
    const p1Res = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: 'Alice' }),
      }),
    );
    const p1 = (await p1Res.json()) as ParticipantIdentity;

    const p2Res = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: 'Bob' }),
      }),
    );
    const p2 = (await p2Res.json()) as ParticipantIdentity;

    // 3. Connect presenter & audience to WebSocket to verify real-time events
    const receivedEvents: string[] = [];
    const coordinator = app.getCoordinator(session.id);
    const mockWs = {
      readyState: 1,
      send: (msg: string) => {
        try {
          const parsed = JSON.parse(msg);
          receivedEvents.push(parsed.type);
        } catch {
          // ignore
        }
      },
      close: () => {},
    } as unknown as WebSocket;
    coordinator.handleConnection(mockWs, '*');

    // 4. Whole-slide scoping & input sanitization:
    // Pass fragment index `s-intro#fragment-2` -> must be anchored to whole slide `s-intro`
    // Pass raw HTML with script tag -> script tag and html stripped
    const q1Res = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/questions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${p1.token}`,
        },
        body: JSON.stringify({
          slideId: 's-intro#fragment-2',
          content: '<b>What is the memory footprint?</b> <script>alert(1)</script>',
          participantName: '<i>Alice M.</i>',
        }),
      }),
    );
    expect(q1Res.status).toBe(201);
    const q1 = (await q1Res.json()) as AudienceQuestion;
    expect(q1.id).toBeDefined();
    expect(q1.slideId).toBe('s-intro'); // whole-slide scoping verified
    expect(q1.content).toBe('What is the memory footprint?'); // XSS stripped
    expect(q1.participantName).toBe('Alice M.'); // participant name sanitized
    expect(q1.status).toBe('pending');
    expect(q1.upvotes).toBe(0);
    expect(receivedEvents).toContain('question.submitted');

    // 5. Submit question defaulting to participant's registered displayName
    const q2Res = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/questions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${p2.token}`,
        },
        body: JSON.stringify({
          slideId: 's-intro',
          content: 'How do you test Durable Objects locally?',
        }),
      }),
    );
    expect(q2Res.status).toBe(201);
    const q2 = (await q2Res.json()) as AudienceQuestion;
    expect(q2.participantName).toBe('Bob');

    // 6. Validation: reject empty content after sanitization
    const emptyQRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/questions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${p1.token}`,
        },
        body: JSON.stringify({
          slideId: 's-intro',
          content: '<p>   <script>alert("xss")</script>   </p>',
        }),
      }),
    );
    expect(emptyQRes.status).toBe(400);

    // 7. Validation: reject question on unrevealed slide (s-clean is not yet revealed)
    const unrevealedQRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/questions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${p1.token}`,
        },
        body: JSON.stringify({
          slideId: 's-clean',
          content: 'Is this revealed?',
        }),
      }),
    );
    expect(unrevealedQRes.status).toBe(403);

    // 8. Presenter navigates to reveal s-clean
    coordinator.handleMessage(
      {} as WebSocket,
      JSON.stringify({
        type: 'slide.changed',
        sessionId: session.id,
        token: session.presenterToken,
        payload: {
          slideId: 's-clean',
          horizontalIndex: 1,
          verticalIndex: 0,
          timestamp: new Date().toISOString(),
        },
      }),
      session.presenterToken,
    );

    // Now question on s-clean succeeds
    const q3Res = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/questions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${p1.token}`,
        },
        body: JSON.stringify({
          slideId: 's-clean',
          content: 'Can domain import application services?',
        }),
      }),
    );
    expect(q3Res.status).toBe(201);
    const q3 = (await q3Res.json()) as AudienceQuestion;
    expect(q3.slideId).toBe('s-clean');

    // 9. Query questions filtered by slideId
    const filterRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/questions?slideId=s-intro`),
    );
    expect(filterRes.status).toBe(200);
    const introQuestions = (await filterRes.json()) as AudienceQuestion[];
    expect(introQuestions).toHaveLength(2);
    expect(introQuestions.every((q) => q.slideId === 's-intro')).toBe(true);

    // 10. Presenter moderation: mark question answered or dismissed
    // Unauthorized attempt returns 403
    const unauthPatch = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/questions/${q1.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${p1.token}`, // attendee token cannot moderate
        },
        body: JSON.stringify({ status: 'answered' }),
      }),
    );
    expect(unauthPatch.status).toBe(403);

    // Authorized presenter marks answered
    const patchAnswered = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/questions/${q1.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.presenterToken}`,
        },
        body: JSON.stringify({ status: 'answered' }),
      }),
    );
    expect(patchAnswered.status).toBe(200);
    const answeredQ1 = (await patchAnswered.json()) as AudienceQuestion;
    expect(answeredQ1.status).toBe('answered');
    expect(receivedEvents).toContain('question.updated');

    // Authorized presenter marks dismissed
    const patchDismissed = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/questions/${q2.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.presenterToken}`,
        },
        body: JSON.stringify({ status: 'dismissed' }),
      }),
    );
    expect(patchDismissed.status).toBe(200);
    const dismissedQ2 = (await patchDismissed.json()) as AudienceQuestion;
    expect(dismissedQ2.status).toBe('dismissed');

    // Invalid status returns 400
    const invalidStatus = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/questions/${q1.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.presenterToken}`,
        },
        body: JSON.stringify({ status: 'invalid-status' }),
      }),
    );
    expect(invalidStatus.status).toBe(400);

    // 11. Rate limiting: verify flood protection
    // Submit until limit is hit
    let hitRateLimit = false;
    for (let i = 0; i < 10; i++) {
      const res = await app.fetch(
        new Request(`https://api.agora.test/api/v1/sessions/${session.id}/questions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${p1.token}`,
          },
          body: JSON.stringify({
            slideId: 's-intro',
            content: `Flood test question ${i}`,
          }),
        }),
      );
      if (res.status === 429) {
        hitRateLimit = true;
        break;
      }
    }
    expect(hitRateLimit).toBe(true);
  });

  it('implements SPEC-007: idempotent upvoting, vote retraction, WebSocket events, and dynamic sorting', async () => {
    // 1. Create presentation & session
    const presRes = await app.fetch(
      new Request('https://api.agora.test/api/v1/presentations', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          title: 'Upvote & Sorting Test Deck',
          endingSlideId: 's-end',
          slides: [
            {
              id: 's-1',
              presentationId: 'p-up',
              title: 'Slide 1',
              horizontalIndex: 0,
              verticalIndex: 0,
              order: 0,
            },
            {
              id: 's-2',
              presentationId: 'p-up',
              title: 'Slide 2',
              horizontalIndex: 1,
              verticalIndex: 0,
              order: 1,
            },
            {
              id: 's-end',
              presentationId: 'p-up',
              title: 'Ending',
              horizontalIndex: 2,
              verticalIndex: 0,
              order: 2,
            },
          ],
        }),
      }),
    );
    const pres = (await presRes.json()) as Presentation;

    const sessionRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/presentations/${pres.id}/sessions`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ status: 'live' }),
      }),
    );
    const session = (await sessionRes.json()) as PresentationSession & { presenterToken: string };

    // 2. Join two attendees
    const joinRes1 = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: 'Alice' }),
      }),
    );
    const p1 = (await joinRes1.json()) as ParticipantIdentity;

    const joinRes2 = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: 'Bob' }),
      }),
    );
    const p2 = (await joinRes2.json()) as ParticipantIdentity;

    // 3. Connect presenter & attendee WebSockets to capture question.upvoted events
    const receivedEvents: Array<{ type: string; payload: unknown }> = [];
    const coordinator = app.getCoordinator(session.id);
    const mockWs = {
      readyState: 1,
      send: (rawMsg: string) => {
        try {
          const parsed = JSON.parse(rawMsg);
          receivedEvents.push({ type: parsed.type, payload: parsed.payload });
        } catch {
          // ignore non-json websocket frames
        }
      },
      close: () => {},
    } as unknown as WebSocket;
    coordinator.handleConnection(mockWs, '*');

    // 4. Submit questions on revealed slide s-1
    const q1Res = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/questions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${p1.token}` },
        body: JSON.stringify({ slideId: 's-1', content: 'Question One: Architecture' }),
      }),
    );
    const q1 = (await q1Res.json()) as AudienceQuestion;

    const q2Res = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/questions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${p2.token}` },
        body: JSON.stringify({ slideId: 's-1', content: 'Question Two: Performance' }),
      }),
    );
    const q2 = (await q2Res.json()) as AudienceQuestion;

    // Ensure distinct timestamps for sorting verification
    q1.createdAt = '2026-10-19T10:00:00.000Z';
    q2.createdAt = '2026-10-19T10:05:00.000Z';
    const sList = app.store.questions.get(session.id);
    if (sList) {
      const sq1 = sList.find((item) => item.id === q1.id);
      if (sq1) sq1.createdAt = q1.createdAt;
      const sq2 = sList.find((item) => item.id === q2.id);
      if (sq2) sq2.createdAt = q2.createdAt;
    }

    // 5. Upvote Q1 by Alice (1st upvote)
    const up1Res = await app.fetch(
      new Request(
        `https://api.agora.test/api/v1/sessions/${session.id}/questions/${q1.id}/upvote`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${p1.token}` },
        },
      ),
    );
    expect(up1Res.status).toBe(200);
    const up1Data = (await up1Res.json()) as AudienceQuestion & {
      userUpvoted: boolean;
      voteCount: number;
      hasUpvoted: boolean;
    };
    expect(up1Data.upvotes).toBe(1);
    expect(up1Data.voteCount).toBe(1);
    expect(up1Data.userUpvoted).toBe(true);
    expect(up1Data.hasUpvoted).toBe(true);
    expect(up1Data.upvotedByParticipantIds).toContain(p1.id);

    // Verify WebSocket event broadcast
    const upEvent = receivedEvents.find((e) => e.type === 'question.upvoted');
    expect(upEvent).toBeDefined();
    expect(upEvent?.payload).toEqual(
      expect.objectContaining({
        questionId: q1.id,
        voteCount: 1,
        upvotes: 1,
        participantId: p1.id,
        hasUpvoted: true,
        userUpvoted: true,
      }),
    );

    // 6. Upvote Q1 by Bob (2nd upvote on Q1)
    const up2Res = await app.fetch(
      new Request(
        `https://api.agora.test/api/v1/sessions/${session.id}/questions/${q1.id}/upvote`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${p2.token}` },
        },
      ),
    );
    expect(up2Res.status).toBe(200);
    const up2Data = (await up2Res.json()) as AudienceQuestion & { userUpvoted: boolean };
    expect(up2Data.upvotes).toBe(2);
    expect(up2Data.upvotedByParticipantIds).toContain(p1.id);
    expect(up2Data.upvotedByParticipantIds).toContain(p2.id);

    // 7. Retract upvote: Alice calls upvote again on Q1 -> toggles off to 1 vote
    const retractRes = await app.fetch(
      new Request(
        `https://api.agora.test/api/v1/sessions/${session.id}/questions/${q1.id}/upvote`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${p1.token}` },
        },
      ),
    );
    expect(retractRes.status).toBe(200);
    const retractData = (await retractRes.json()) as AudienceQuestion & { userUpvoted: boolean };
    expect(retractData.upvotes).toBe(1);
    expect(retractData.userUpvoted).toBe(false);
    expect(retractData.upvotedByParticipantIds).not.toContain(p1.id);
    expect(retractData.upvotedByParticipantIds).toContain(p2.id);

    // 8. Bob upvotes Q2 twice: 1st adds, 2nd adds more upvotes to test sorting
    // Give Q2 3 upvotes from a third participant
    const joinRes3 = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: 'Charlie' }),
      }),
    );
    const p3 = (await joinRes3.json()) as ParticipantIdentity;

    await app.fetch(
      new Request(
        `https://api.agora.test/api/v1/sessions/${session.id}/questions/${q2.id}/upvote`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${p1.token}` },
        },
      ),
    );
    await app.fetch(
      new Request(
        `https://api.agora.test/api/v1/sessions/${session.id}/questions/${q2.id}/upvote`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${p2.token}` },
        },
      ),
    );
    await app.fetch(
      new Request(
        `https://api.agora.test/api/v1/sessions/${session.id}/questions/${q2.id}/upvote`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${p3.token}` },
        },
      ),
    );

    // Q2 now has 3 upvotes, Q1 has 1 upvote

    // 9. Query questions sorted by votes (descending default)
    const listVotesRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/questions?sortBy=votes`),
    );
    expect(listVotesRes.status).toBe(200);
    const listVotes = (await listVotesRes.json()) as AudienceQuestion[];
    expect(listVotes).toHaveLength(2);
    expect(listVotes[0]?.id).toBe(q2.id); // 3 upvotes
    expect(listVotes[1]?.id).toBe(q1.id); // 1 upvote

    // Query questions sorted by votes ascending
    const listVotesAscRes = await app.fetch(
      new Request(
        `https://api.agora.test/api/v1/sessions/${session.id}/questions?sortBy=votes&order=asc`,
      ),
    );
    expect(listVotesAscRes.status).toBe(200);
    const listVotesAsc = (await listVotesAscRes.json()) as AudienceQuestion[];
    expect(listVotesAsc[0]?.id).toBe(q1.id);
    expect(listVotesAsc[1]?.id).toBe(q2.id);

    // Query questions sorted by time
    const listTimeRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/questions?sortBy=time`),
    );
    expect(listTimeRes.status).toBe(200);
    const listTime = (await listTimeRes.json()) as AudienceQuestion[];
    expect(listTime[0]?.id).toBe(q2.id); // q2 created after q1

    // 10. Attempt upvoting question on unrevealed slide returns 403 Forbidden
    // Manually push a question with unrevealed slideId into session store
    const unrevealedQ: AudienceQuestion = {
      id: 'q-secret',
      sessionId: session.id,
      slideId: 's-2', // s-2 is not yet revealed
      participantId: p1.id,
      content: 'Secret slide question',
      status: 'pending',
      upvotes: 0,
      createdAt: new Date().toISOString(),
    };
    const sQuestions = app.store.questions.get(session.id) || [];
    sQuestions.push(unrevealedQ);
    app.store.questions.set(session.id, sQuestions);

    const unrevealedUpvoteRes = await app.fetch(
      new Request(
        `https://api.agora.test/api/v1/sessions/${session.id}/questions/${unrevealedQ.id}/upvote`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${p1.token}` },
        },
      ),
    );
    expect(unrevealedUpvoteRes.status).toBe(403);
  });

  it('SPEC-009: Durable Object aggregates reactions, enforces rate limits, rejects unrevealed slides, and broadcasts batched summaries over WebSockets', async () => {
    // 1. Create presentation and session
    const presRes = await app.fetch(
      new Request('https://api.agora.test/api/v1/presentations', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          title: 'Reactions Test Deck',
          endingSlideId: 'slide-2',
          slides: [
            {
              id: 'slide-1',
              presentationId: 'p-react',
              title: 'Intro',
              horizontalIndex: 0,
              verticalIndex: 0,
              order: 0,
            },
            {
              id: 'slide-2',
              presentationId: 'p-react',
              title: 'Secret',
              horizontalIndex: 1,
              verticalIndex: 0,
              order: 1,
            },
          ],
        }),
      }),
    );
    const pres = (await presRes.json()) as Presentation;

    const sessionRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/presentations/${pres.id}/sessions`, {
        method: 'POST',
        headers: adminHeaders,
      }),
    );
    expect(sessionRes.status).toBe(201);
    const session = (await sessionRes.json()) as PresentationSession & { presenterToken: string };

    // 2. Join participant Alice
    const joinRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: 'Alice' }),
      }),
    );
    const alice = (await joinRes.json()) as ParticipantIdentity;

    const coordinator = app.getCoordinator(session.id);
    const receivedMessages: string[] = [];
    const mockWs = {
      readyState: 1,
      send: (data: string) => {
        receivedMessages.push(data);
      },
      close: () => {},
    } as unknown as WebSocket;

    coordinator.handleConnection(mockWs, '*', alice.token);

    // Clear initial snapshot
    receivedMessages.length = 0;

    // 3. Alice sends 👍 reaction on revealed slide-1
    const accepted = coordinator.handleMessage(
      mockWs,
      JSON.stringify({
        type: 'reaction.added',
        token: alice.token,
        payload: {
          slideId: 'slide-1',
          reaction: '👍',
        },
      }),
    );
    expect(accepted).toBe(true);

    // Flush batched reaction summary
    coordinator.flushReactionSummaries();
    expect(receivedMessages.length).toBeGreaterThanOrEqual(1);
    const summaryMsg = JSON.parse(receivedMessages[receivedMessages.length - 1]!);
    expect(summaryMsg.type).toBe('reaction.summary');
    expect(summaryMsg.payload.slideId).toBe('slide-1');
    expect(summaryMsg.payload.counts['👍']).toBe(1);
    expect(summaryMsg.payload.counts['❤️']).toBe(0);

    // 4. Batch aggregation of multiple reactions
    coordinator.handleMessage(
      mockWs,
      JSON.stringify({
        type: 'reaction.added',
        token: alice.token,
        payload: { slideId: 'slide-1', reaction: '👍' },
      }),
    );
    coordinator.handleMessage(
      mockWs,
      JSON.stringify({
        type: 'reaction.added',
        token: alice.token,
        payload: { slideId: 'slide-1', reaction: '❤️' },
      }),
    );

    coordinator.flushReactionSummaries();
    const batchSummary = JSON.parse(receivedMessages[receivedMessages.length - 1]!);
    expect(batchSummary.type).toBe('reaction.summary');
    expect(batchSummary.payload.counts['👍']).toBe(2);
    expect(batchSummary.payload.counts['❤️']).toBe(1);

    // 5. Unrevealed slide rejection over WebSocket
    const unrevealedAccepted = coordinator.handleMessage(
      mockWs,
      JSON.stringify({
        type: 'reaction.added',
        token: alice.token,
        payload: { slideId: 'slide-2', reaction: '😴' },
      }),
    );
    expect(unrevealedAccepted).toBe(false);
    const errSlideMsg = JSON.parse(receivedMessages[receivedMessages.length - 1]!);
    expect(errSlideMsg.type).toBe('error');
    expect(errSlideMsg.payload.code).toBe('SLIDE_NOT_REVEALED');

    // 6. Rate limiting enforcement on rapid reaction flood
    let rateLimitTriggered = false;
    for (let i = 0; i < 15; i++) {
      const ok = coordinator.handleMessage(
        mockWs,
        JSON.stringify({
          type: 'reaction.added',
          token: alice.token,
          payload: { slideId: 'slide-1', reaction: '👍' },
        }),
      );
      if (!ok) {
        rateLimitTriggered = true;
      }
    }
    expect(rateLimitTriggered).toBe(true);
    const lastMsg = JSON.parse(receivedMessages[receivedMessages.length - 1]!);
    expect(lastMsg.type).toBe('error');
    expect(lastMsg.payload.code).toBe('RATE_LIMIT_EXCEEDED');

    // 7. REST API reaction submission with rate limiting and unrevealed slide rejection
    const restReactionRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/reactions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${alice.token}`,
        },
        body: JSON.stringify({ slideId: 'slide-1', reaction: '😴' }),
      }),
    );
    expect(restReactionRes.status).toBe(200);
    const restData = (await restReactionRes.json()) as { ok: boolean; summary: ReactionCounts };
    expect(restData.ok).toBe(true);
    expect(restData.summary['😴']).toBe(1);

    // Reject unrevealed slide via REST -> 403
    const restUnrevealedRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/reactions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${alice.token}`,
        },
        body: JSON.stringify({ slideId: 'slide-2', reaction: '🤔' }),
      }),
    );
    expect(restUnrevealedRes.status).toBe(403);

    // Destroy coordinator
    coordinator.destroy();
  });

  it('implements SPEC-010: single/multi/binary poll formats, presenter lifecycle, participant voting invariants, and DO persistence', async () => {
    // 1. Setup presentation and session
    const presRes = await app.fetch(
      new Request('https://api.agora.test/api/v1/presentations', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          title: 'Interactive Polls Keynote',
          endingSlideId: 'slide-poll-2',
          slides: [
            {
              id: 'slide-poll-1',
              presentationId: 'p-poll',
              title: 'Slide 1 - Architecture Poll',
              horizontalIndex: 0,
              verticalIndex: 0,
              order: 0,
            },
            {
              id: 'slide-poll-2',
              presentationId: 'p-poll',
              title: 'Slide 2 - Feedback Poll',
              horizontalIndex: 1,
              verticalIndex: 0,
              order: 1,
            },
          ],
        }),
      }),
    );
    const pres = (await presRes.json()) as Presentation;

    const sRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/presentations/${pres.id}/sessions`, {
        method: 'POST',
        headers: adminHeaders,
      }),
    );
    const session = (await sRes.json()) as PresentationSession & { presenterToken: string };
    const presenterHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.presenterToken}`,
    };

    const invalidPollPayloads = [
      {
        slideId: 'slide-poll-1',
        question: 'Invalid type',
        type: 'unknown',
        options: [{ id: 'a' }],
      },
      {
        slideId: 'slide-poll-1',
        question: 'Invalid status',
        status: 'revealed',
        options: [{ id: 'a' }],
      },
      { slideId: 'slide-poll-1', question: 'Blank option ID', options: [{ id: '  ' }] },
      {
        slideId: 'slide-poll-1',
        question: 'Duplicate option IDs',
        options: [{ id: 'a' }, { id: 'a' }],
      },
    ];
    for (const payload of invalidPollPayloads) {
      const invalidResponse = await app.fetch(
        new Request(`https://api.agora.test/api/v1/sessions/${session.id}/polls`, {
          method: 'POST',
          headers: presenterHeaders,
          body: JSON.stringify(payload),
        }),
      );
      expect(invalidResponse.status).toBe(400);
    }

    // Join attendees Alice and Bob
    const joinAlice = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: 'Alice' }),
      }),
    );
    const alice = (await joinAlice.json()) as ParticipantIdentity;

    const joinBob = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: 'Bob' }),
      }),
    );
    const bob = (await joinBob.json()) as ParticipantIdentity;

    // 2. Presenter creates a single-choice poll on slide-poll-1
    const createSingleRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/polls`, {
        method: 'POST',
        headers: presenterHeaders,
        body: JSON.stringify({
          slideId: 'slide-poll-1',
          question: 'What is your primary state storage?',
          type: 'single-choice',
          status: 'open',
          options: [
            { id: 'opt-d1', text: 'Cloudflare D1 SQLite' },
            { id: 'opt-do', text: 'Durable Objects Embedded SQLite' },
            { id: 'opt-kv', text: 'Workers KV' },
          ],
        }),
      }),
    );
    expect(createSingleRes.status).toBe(201);
    const singlePoll = (await createSingleRes.json()) as PollDefinition;
    expect(singlePoll.status).toBe('open');

    // 3. Presenter creates a binary poll on slide-poll-1
    const createBinaryRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/polls`, {
        method: 'POST',
        headers: presenterHeaders,
        body: JSON.stringify({
          slideId: 'slide-poll-1',
          question: 'Do you run unit tests in CI on every push?',
          type: 'binary',
          status: 'open',
          options: [
            { id: 'bin-yes', text: 'Yes' },
            { id: 'bin-no', text: 'No' },
          ],
        }),
      }),
    );
    expect(createBinaryRes.status).toBe(201);
    await createBinaryRes.json();

    // 4. Presenter creates a multiple-choice poll on slide-poll-2 (currently unrevealed slide)
    const createMultiRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/polls`, {
        method: 'POST',
        headers: presenterHeaders,
        body: JSON.stringify({
          slideId: 'slide-poll-2',
          question: 'Which features do you want next?',
          type: 'multiple-choice',
          status: 'open',
          options: [
            { id: 'm-export', text: 'Slide PNG Export' },
            { id: 'm-charts', text: 'Interactive Charts' },
            { id: 'm-a11y', text: 'A11y Enhancements' },
          ],
        }),
      }),
    );
    expect(createMultiRes.status).toBe(201);
    const multiPoll = (await createMultiRes.json()) as PollDefinition;

    // 5. Voting on an unrevealed slide (slide-poll-2) is rejected with 403
    const unrevealedVoteRes = await app.fetch(
      new Request(
        `https://api.agora.test/api/v1/sessions/${session.id}/polls/${multiPoll.id}/vote`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${alice.token}`,
          },
          body: JSON.stringify({ selectedOptionIds: ['m-export', 'm-charts'] }),
        },
      ),
    );
    expect(unrevealedVoteRes.status).toBe(403);

    // 6. Voting invariant: single-choice rejects multiple options with 400
    const invalidMultiSelectRes = await app.fetch(
      new Request(
        `https://api.agora.test/api/v1/sessions/${session.id}/polls/${singlePoll.id}/vote`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${alice.token}`,
          },
          body: JSON.stringify({ selectedOptionIds: ['opt-d1', 'opt-do'] }),
        },
      ),
    );
    expect(invalidMultiSelectRes.status).toBe(400);

    // Voting invariant: invalid option ID rejected with 400
    const invalidOptRes = await app.fetch(
      new Request(
        `https://api.agora.test/api/v1/sessions/${session.id}/polls/${singlePoll.id}/vote`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${alice.token}`,
          },
          body: JSON.stringify({ optionId: 'invalid-non-existent-option' }),
        },
      ),
    );
    expect(invalidOptRes.status).toBe(400);

    // 7. Alice votes on single-choice poll -> 200 OK
    const aliceVoteRes = await app.fetch(
      new Request(
        `https://api.agora.test/api/v1/sessions/${session.id}/polls/${singlePoll.id}/vote`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${alice.token}`,
          },
          body: JSON.stringify({ optionId: 'opt-do' }),
        },
      ),
    );
    expect(aliceVoteRes.status).toBe(200);

    // Voting invariant: Alice voting again in singlePoll rejected with 409 (duplicate vote)
    const duplicateVoteRes = await app.fetch(
      new Request(
        `https://api.agora.test/api/v1/sessions/${session.id}/polls/${singlePoll.id}/vote`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${alice.token}`,
          },
          body: JSON.stringify({ optionId: 'opt-d1' }),
        },
      ),
    );
    expect(duplicateVoteRes.status).toBe(409);

    // Bob votes on single-choice poll -> 200 OK
    const bobVoteRes = await app.fetch(
      new Request(
        `https://api.agora.test/api/v1/sessions/${session.id}/polls/${singlePoll.id}/vote`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${bob.token}`,
          },
          body: JSON.stringify({ optionId: 'opt-do' }),
        },
      ),
    );
    expect(bobVoteRes.status).toBe(200);

    const audienceStateRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}`),
    );
    const audienceState = (await audienceStateRes.json()) as {
      activePolls: Array<{
        pollId: string;
        totalResponses: number;
        countsByOptionId: Record<string, number>;
      }>;
    };
    const audiencePoll = audienceState.activePolls.find((poll) => poll.pollId === singlePoll.id);
    expect(audiencePoll?.totalResponses).toBe(0);
    expect(audiencePoll?.countsByOptionId['opt-do']).toBe(0);
    expect(audienceState.activePolls.some((poll) => poll.pollId === multiPoll.id)).toBe(false);

    const presenterStateRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}`, {
        headers: presenterHeaders,
      }),
    );
    const presenterState = (await presenterStateRes.json()) as {
      activePolls: Array<{
        pollId: string;
        totalResponses: number;
        countsByOptionId: Record<string, number>;
      }>;
    };
    const presenterPoll = presenterState.activePolls.find((poll) => poll.pollId === singlePoll.id);
    expect(presenterPoll?.totalResponses).toBe(2);
    expect(presenterPoll?.countsByOptionId['opt-do']).toBe(2);
    expect(presenterState.activePolls.some((poll) => poll.pollId === multiPoll.id)).toBe(true);

    // 8. Presenter closes poll -> voting while closed rejected with 400
    const closeRes = await app.fetch(
      new Request(
        `https://api.agora.test/api/v1/sessions/${session.id}/polls/${singlePoll.id}/close`,
        {
          method: 'POST',
          headers: presenterHeaders,
        },
      ),
    );
    expect(closeRes.status).toBe(200);
    const closedData = (await closeRes.json()) as PollDefinition;
    expect(closedData.status).toBe('closed');

    // Voting when closed -> 400
    const voteClosedRes = await app.fetch(
      new Request(
        `https://api.agora.test/api/v1/sessions/${session.id}/polls/${singlePoll.id}/vote`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${alice.token}`,
          },
          body: JSON.stringify({ optionId: 'opt-kv' }),
        },
      ),
    );
    expect(voteClosedRes.status).toBe(400);

    // Presenter can re-open poll on demand
    const reopenRes = await app.fetch(
      new Request(
        `https://api.agora.test/api/v1/sessions/${session.id}/polls/${singlePoll.id}/open`,
        {
          method: 'POST',
          headers: presenterHeaders,
        },
      ),
    );
    expect(reopenRes.status).toBe(200);

    // 9. Presenter reveals poll results to projector/audience
    const revealRes = await app.fetch(
      new Request(
        `https://api.agora.test/api/v1/sessions/${session.id}/polls/${singlePoll.id}/reveal`,
        {
          method: 'POST',
          headers: presenterHeaders,
        },
      ),
    );
    expect(revealRes.status).toBe(200);
    const revealSummary = (await revealRes.json()) as {
      pollId: string;
      totalResponses: number;
      countsByOptionId: Record<string, number>;
      percentagesByOptionId: Record<string, number>;
    };
    expect(revealSummary.pollId).toBe(singlePoll.id);
    expect(revealSummary.totalResponses).toBe(2);
    expect(revealSummary.countsByOptionId['opt-do']).toBe(2);

    // 10. Reveal slide 2 and vote on multiple-choice poll
    const revealSlide2Res = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/slide`, {
        method: 'POST',
        headers: presenterHeaders,
        body: JSON.stringify({ slideId: 'slide-poll-2', indexh: 1, indexv: 0 }),
      }),
    );
    expect(revealSlide2Res.status).toBe(200);

    const repeatedChoiceRes = await app.fetch(
      new Request(
        `https://api.agora.test/api/v1/sessions/${session.id}/polls/${multiPoll.id}/vote`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${alice.token}`,
          },
          body: JSON.stringify({ selectedOptionIds: ['m-export', 'm-export'] }),
        },
      ),
    );
    expect(repeatedChoiceRes.status).toBe(400);

    // Multiple-choice poll allows selecting 2 options
    const multiVoteRes = await app.fetch(
      new Request(
        `https://api.agora.test/api/v1/sessions/${session.id}/polls/${multiPoll.id}/vote`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${alice.token}`,
          },
          body: JSON.stringify({ selectedOptionIds: ['m-export', 'm-a11y'] }),
        },
      ),
    );
    expect(multiVoteRes.status).toBe(200);

    // Presenter reveals multiple-choice poll results
    const revealMultiRes = await app.fetch(
      new Request(
        `https://api.agora.test/api/v1/sessions/${session.id}/polls/${multiPoll.id}/reveal`,
        {
          method: 'POST',
          headers: presenterHeaders,
        },
      ),
    );
    expect(revealMultiRes.status).toBe(200);
    const multiSummary = (await revealMultiRes.json()) as {
      totalResponses: number;
      countsByOptionId: Record<string, number>;
    };
    expect(multiSummary.totalResponses).toBe(1);
    expect(multiSummary.countsByOptionId['m-export']).toBe(1);
    expect(multiSummary.countsByOptionId['m-a11y']).toBe(1);

    // 11. Verify GET /api/v1/sessions/:id/polls lists all session polls
    const listPollsRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/polls`, {
        headers: presenterHeaders,
      }),
    );
    expect(listPollsRes.status).toBe(200);
    const listedPolls = (await listPollsRes.json()) as PollDefinition[];
    expect(listedPolls.length).toBe(3);
  });

  it('ingests Reveal.js deck archive (ZIP), automatically parses 2D slides, persists to R2, and serves deck with injected plugin (SPEC-001, Phase 2 & 3)', async () => {
    // 1. Create a sample Reveal.js ZIP archive with index.html and assets
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agora-deck-test-'));
    try {
      const deckHtml = `<!doctype html>
<html>
  <head>
    <title>Agora Architecture 2026</title>
    <link rel="stylesheet" href="css/theme.css">
  </head>
  <body>
    <div class="reveal">
      <div class="slides">
        <section data-slide-id="title-slide" data-title="Title Slide">
          <h1>Welcome to Agora</h1>
        </section>
        <section>
          <section data-slide-id="arch-overview" data-title="Edge Topology">
            <h2>Cloudflare Workers &amp; Durable Objects</h2>
          </section>
          <section data-slide-id="arch-storage" data-title="Persistent Storage">
            <h2>D1 + Local R2 Bucket</h2>
          </section>
        </section>
        <section data-slide-id="qa-slide" data-component="audience-qa">
          <h2>Live Audience Q&amp;A</h2>
        </section>
      </div>
    </div>
  </body>
</html>`;

      fs.writeFileSync(path.join(tmpDir, 'index.html'), deckHtml, 'utf8');
      fs.mkdirSync(path.join(tmpDir, 'css'), { recursive: true });
      fs.writeFileSync(
        path.join(tmpDir, 'css', 'theme.css'),
        'body { background: #090d16; color: #f8fafc; }',
        'utf8',
      );
      fs.mkdirSync(path.join(tmpDir, 'images'), { recursive: true });
      fs.writeFileSync(
        path.join(tmpDir, 'images', 'logo.png'),
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      );

      const zipPath = path.join(tmpDir, 'presentation.zip');
      execSync(`cd "${tmpDir}" && zip -r "${zipPath}" index.html css images`);
      const zipBytes = fs.readFileSync(zipPath);

      // 2. Upload via POST /api/v1/presentations/upload using multipart/form-data
      const formData = new FormData();
      formData.append(
        'file',
        new Blob([zipBytes], { type: 'application/zip' }),
        'presentation.zip',
      );
      formData.append('title', 'Distributed Presenter Architecture');
      formData.append('description', 'Reveal.js 2D deck ingested via ZIP');

      const uploadRes = await app.fetch(
        new Request('https://api.agora.test/api/v1/presentations/upload', {
          method: 'POST',
          headers: {
            'x-admin-token': adminSecret,
          },
          body: formData,
        }),
      );

      expect(uploadRes.status).toBe(201);
      const uploadData = (await uploadRes.json()) as {
        presentation: Presentation;
        slides: SlideMetadata[];
        fileCount: number;
        deckUrl: string;
      };

      const presId = uploadData.presentation.id;
      expect(presId).toBeDefined();
      expect(uploadData.presentation.title).toBe('Distributed Presenter Architecture');
      expect(uploadData.presentation.description).toBe('Reveal.js 2D deck ingested via ZIP');
      expect(uploadData.fileCount).toBeGreaterThanOrEqual(3);

      // Verify automatic slide parser parsed 4 slides (1 flat + 2 vertical + 1 Q&A)
      expect(uploadData.slides).toHaveLength(4);
      expect(uploadData.slides[0]).toMatchObject({
        id: 'title-slide',
        horizontalIndex: 0,
        verticalIndex: 0,
        order: 0,
        title: 'Title Slide',
      });
      expect(uploadData.slides[1]).toMatchObject({
        id: 'arch-overview',
        horizontalIndex: 1,
        verticalIndex: 0,
        order: 1,
        title: 'Edge Topology',
      });
      expect(uploadData.slides[2]).toMatchObject({
        id: 'arch-storage',
        horizontalIndex: 1,
        verticalIndex: 1,
        order: 2,
        title: 'Persistent Storage',
      });
      expect(uploadData.slides[3]).toMatchObject({
        id: 'qa-slide',
        horizontalIndex: 2,
        verticalIndex: 0,
        order: 3,
        title: 'Live Audience Q&A',
        isQaSlide: true,
      });

      // 3. Verify GET /deck/:presentationId/index.html serves index.html with injected script
      const indexRes = await app.fetch(
        new Request(`https://api.agora.test/deck/${presId}/index.html`),
      );
      expect(indexRes.status).toBe(200);
      expect(indexRes.headers.get('content-type')).toContain('text/html');
      const indexText = await indexRes.text();
      expect(indexText).toContain('Welcome to Agora');
      expect(indexText).toContain('/assets/agora-reveal-plugin.js');
      expect(indexText).toContain('AgoraRevealSync');

      // 4. Verify GET /deck/:presentationId (root without trailing path) defaults to index.html with injected script
      const rootDeckRes = await app.fetch(new Request(`https://api.agora.test/deck/${presId}`));
      expect(rootDeckRes.status).toBe(200);
      const rootDeckText = await rootDeckRes.text();
      expect(rootDeckText).toContain('/assets/agora-reveal-plugin.js');

      // 5. Verify static assets served with accurate MIME types
      const cssRes = await app.fetch(
        new Request(`https://api.agora.test/deck/${presId}/css/theme.css`),
      );
      expect(cssRes.status).toBe(200);
      expect(cssRes.headers.get('content-type')).toContain('text/css');
      const cssContent = await cssRes.text();
      expect(cssContent).toContain('#090d16');

      const imgRes = await app.fetch(
        new Request(`https://api.agora.test/deck/${presId}/images/logo.png`),
      );
      expect(imgRes.status).toBe(200);
      expect(imgRes.headers.get('content-type')).toContain('image/png');

      // 6. Verify non-existent deck asset returns 404
      const missingAssetRes = await app.fetch(
        new Request(`https://api.agora.test/deck/${presId}/not-found.js`),
      );
      expect(missingAssetRes.status).toBe(404);

      // 7. Verify non-existent presentation returns 404
      const missingPresRes = await app.fetch(
        new Request('https://api.agora.test/deck/pres-does-not-exist/index.html'),
      );
      expect(missingPresRes.status).toBe(404);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('ingests standalone HTML deck, extracts title from document, and serves Reveal plugin bundle', async () => {
    // 1. Upload standalone HTML file via raw POST
    const htmlDeck = `<!doctype html>
<html>
  <head><title>Standalone Lightning Talk</title></head>
  <body>
    <div class="reveal"><div class="slides">
      <section data-slide-id="intro"><h2>Opening Remarks</h2></section>
      <section data-slide-id="demo"><h2>Live Demonstration</h2></section>
    </div></div>
  </body>
</html>`;

    const uploadRes = await app.fetch(
      new Request('https://api.agora.test/api/v1/presentations/upload', {
        method: 'POST',
        headers: {
          'x-admin-token': adminSecret,
          'Content-Type': 'text/html; charset=utf-8',
        },
        body: htmlDeck,
      }),
    );

    expect(uploadRes.status).toBe(201);
    const result = (await uploadRes.json()) as {
      presentation: Presentation;
      slides: SlideMetadata[];
    };
    expect(result.presentation.title).toBe('Standalone Lightning Talk');
    expect(result.slides).toHaveLength(2);
    expect(result.slides[0]?.title).toBe('Opening Remarks');
    expect(result.slides[1]?.title).toBe('Live Demonstration');

    // 2. Verify GET /assets/agora-reveal-plugin.js
    const pluginRes = await app.fetch(
      new Request('https://api.agora.test/assets/agora-reveal-plugin.js'),
    );
    expect(pluginRes.status).toBe(200);
    expect(pluginRes.headers.get('content-type')).toContain('application/javascript');
    const pluginCode = await pluginRes.text();
    expect(pluginCode).toContain('RevealAudience');
    expect(pluginCode).toContain('AgoraRevealSync');

    // 3. Unauthorized upload rejected with 401
    const unauthRes = await app.fetch(
      new Request('https://api.agora.test/api/v1/presentations/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'text/html' },
        body: '<html></html>',
      }),
    );
    expect(unauthRes.status).toBe(401);

    // 4. Empty body rejected with 400
    const emptyRes = await app.fetch(
      new Request('https://api.agora.test/api/v1/presentations/upload', {
        method: 'POST',
        headers: { 'x-admin-token': adminSecret, 'Content-Type': 'application/zip' },
        body: new Uint8Array(0),
      }),
    );
    expect(emptyRes.status).toBe(400);
  });

  it('serves full-screen hosted projector deck view with floating HUD, reaction stream, and poll overlay when presentation has uploaded deck', async () => {
    // 1. Ingest a Reveal deck with index.html
    const presRes = await app.fetch(
      new Request('https://api.agora.test/api/v1/presentations/upload', {
        method: 'POST',
        headers: {
          'x-admin-token': adminSecret,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: 'Hosted Projector Deck Showcase',
          html: `<!doctype html>
<html>
  <head><title>Keynote Presentation</title></head>
  <body>
    <div class="reveal"><div class="slides">
      <section data-slide-id="slide-1"><h1>Cloud Native Architecture</h1></section>
      <section data-slide-id="slide-2"><h2>Edge Compute Networks</h2></section>
    </div></div>
  </body>
</html>`,
        }),
      }),
    );
    expect(presRes.status).toBe(201);
    const presData = (await presRes.json()) as { presentation: Presentation };
    const presentationId = presData.presentation.id;

    // 2. Start a live session
    const sessRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/presentations/${presentationId}/sessions`, {
        method: 'POST',
        headers: {
          'x-admin-token': adminSecret,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ status: 'live' }),
      }),
    );
    expect(sessRes.status).toBe(201);
    const sessionData = (await sessRes.json()) as PresentationSession & { presenterToken: string };
    const sessionId = sessionData.id;

    // 3. GET /projector/:sessionId renders the full-screen hosted projector deck shell
    const projectorRes = await app.fetch(
      new Request(`https://api.agora.test/projector/${sessionId}`),
    );
    expect(projectorRes.status).toBe(200);
    expect(projectorRes.headers.get('content-type')).toContain('text/html');
    const html = await projectorRes.text();

    // Verify title and full-screen Reveal iframe
    expect(html).toContain('Agora Projector View');
    expect(html).toContain('id="projector-deck-frame"');
    expect(html).toContain(
      `src="/deck/${encodeURIComponent(presentationId)}/index.html?sessionId=${encodeURIComponent(sessionId)}&role=projection"`,
    );

    // Verify non-intrusive floating HUD with join QR, join URL, and attendee count
    expect(html).toContain('id="projector-hud"');
    expect(html).toContain('class="hud-qr"');
    expect(html).toContain(`/audience/${sessionId}`);
    expect(html).toContain('id="attendee-count"');

    // Verify floating emoji reaction stream
    expect(html).toContain('id="reaction-stream"');
    expect(html).toContain('floating-reaction');

    // Verify real-time poll overlay modal with bar chart container and close button
    expect(html).toContain('id="poll-overlay"');
    expect(html).not.toContain('wordcloud-overlay');
    expect(html).toContain('id="poll-modal-title"');
    expect(html).toContain('id="poll-modal-options"');
    expect(html).toContain('id="btn-close-poll"');

    // Verify offline fallback and keyboard navigation forwarding
    expect(html).toContain('ArrowRight');
    expect(html).toContain('ArrowLeft');
    expect(html).toContain('reveal.next()');
    expect(html).toContain('reveal.prev()');

    const stage = await app.fetch(
      new Request(
        `https://api.agora.test/projector/${sessionId}?token=${encodeURIComponent(sessionData.presenterToken)}`,
      ),
    );
    expect(stage.status).toBe(200);
    const stageHtml = await stage.text();
    expect(stageHtml).toContain('id="projector-deck-frame"');
    expect(stageHtml).toContain('role=stage');
    expect(stageHtml).toContain('class="join-qr"');
    expect(stageHtml).not.toContain('id="poll-overlay"');
    expect(stageHtml).not.toContain('id="wordcloud-overlay"');

    // Verify WebSocket connection with retry
    expect(html).toContain('/ws?role=projection');
    expect(html).toContain('slide.changed');
    expect(html).toContain('reaction.added');
    expect(html).toContain('poll.results');

    // 4. Verify fragment endpoint continues to work without leak of private controls
    const fragmentRes = await app.fetch(
      new Request(`https://api.agora.test/projector/${sessionId}?fragment=1`),
    );
    expect(fragmentRes.status).toBe(200);
    const fragmentHtml = await fragmentRes.text();
    expect(fragmentHtml).not.toContain('data-action="nav-right"');
    expect(fragmentHtml).not.toContain('Complete Session');
  });

  it('imports and synchronizes presentations from GitHub repositories via POST /api/v1/presentations/github-sync', async () => {
    // 1. Authentication guards
    const unauthRes = await app.fetch(
      new Request('https://api.agora.test/api/v1/presentations/github-sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repoUrl: 'https://github.com/agora/slides' }),
      }),
    );
    expect(unauthRes.status).toBe(401);

    const badUrlRes = await app.fetch(
      new Request('https://api.agora.test/api/v1/presentations/github-sync', {
        method: 'POST',
        headers: { 'x-admin-token': adminSecret, 'Content-Type': 'application/json' },
        body: JSON.stringify({ repoUrl: 'https://not-github.com/slides' }),
      }),
    );
    expect(badUrlRes.status).toBe(400);
    expect((await badUrlRes.json()) as { error: string }).toMatchObject({
      error: expect.stringContaining('Invalid GitHub repository URL'),
    });

    // 2. Prepare mock tarball archive with Reveal.js presentation
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agora-gh-sync-'));
    const deckDir = path.join(tmpDir, 'owner-repo-commit123');
    fs.mkdirSync(deckDir, { recursive: true });

    const deckHtml = `<!doctype html>
<html>
  <head><title>GitHub Synchronized Deck</title></head>
  <body>
    <div class="reveal"><div class="slides">
      <section data-slide-id="intro" data-title="GitHub Sync Intro"><h1>Synced from GitHub</h1></section>
      <section data-slide-id="features" data-title="Live Capabilities"><h2>Real-Time Sync</h2></section>
    </div></div>
  </body>
</html>`;
    fs.writeFileSync(path.join(deckDir, 'index.html'), deckHtml, 'utf8');
    fs.mkdirSync(path.join(deckDir, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(deckDir, 'assets', 'style.css'), 'body { margin: 0; }', 'utf8');

    const tarPath = path.join(tmpDir, 'archive.tar.gz');
    execSync(`tar -czf "${tarPath}" -C "${tmpDir}" owner-repo-commit123`);
    const tarBytes = fs.readFileSync(tarPath);

    // Mock global fetch for GitHub archive download
    const originalFetch = globalThis.fetch;
    try {
      globalThis.fetch = async (input, init) => {
        if (isGitHubUrl(input)) {
          return new Response(tarBytes, {
            status: 200,
            headers: { 'Content-Type': 'application/x-gzip' },
          });
        }
        return originalFetch(input, init);
      };

      // 3. Import new presentation from GitHub
      const syncRes = await app.fetch(
        new Request('https://api.agora.test/api/v1/presentations/github-sync', {
          method: 'POST',
          headers: {
            'x-admin-token': adminSecret,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            repoUrl: 'https://github.com/my-org/my-presentation',
            branch: 'main',
            presentationTitle: 'My GitHub Presentation',
          }),
        }),
      );

      expect(syncRes.status).toBe(201);
      const syncData = (await syncRes.json()) as {
        presentation: Presentation;
        slides: SlideMetadata[];
        fileCount: number;
        deckUrl: string;
        syncedAt: string;
      };

      const presId = syncData.presentation.id;
      expect(presId).toBeDefined();
      expect(syncData.presentation.title).toBe('My GitHub Presentation');
      expect(syncData.presentation.githubRepoUrl).toBe('https://github.com/my-org/my-presentation');
      expect(syncData.presentation.githubBranch).toBe('main');
      expect(syncData.presentation.revision).toBe('rev-1');
      expect(syncData.slides).toHaveLength(2);
      expect(syncData.slides[0]?.title).toBe('GitHub Sync Intro');
      expect(syncData.slides[1]?.title).toBe('Live Capabilities');
      expect(syncData.deckUrl).toBe(`/deck/${presId}/index.html`);
      expect(syncData.syncedAt).toBeDefined();

      // 4. Verify deck assets are served with RevealAudience plugin injected
      const deckRes = await app.fetch(
        new Request(`https://api.agora.test/deck/${presId}/index.html`),
      );
      expect(deckRes.status).toBe(200);
      const deckContent = await deckRes.text();
      expect(deckContent).toContain('Synced from GitHub');
      expect(deckContent).toContain('Agora Reveal.js Audience Synchronization Plugin');

      // 5. One-click re-sync existing presentation (bumping revision)
      // Update the deck in the tarball with a third slide
      const updatedDeckHtml = `<!doctype html>
<html>
  <head><title>GitHub Synchronized Deck v2</title></head>
  <body>
    <div class="reveal"><div class="slides">
      <section data-slide-id="intro" data-title="GitHub Sync Intro"><h1>Synced from GitHub</h1></section>
      <section data-slide-id="features" data-title="Live Capabilities"><h2>Real-Time Sync</h2></section>
      <section data-slide-id="conclusion" data-title="Next Steps"><h2>Conclusion &amp; Roadmap</h2></section>
    </div></div>
  </body>
</html>`;
      fs.writeFileSync(path.join(deckDir, 'index.html'), updatedDeckHtml, 'utf8');
      execSync(`tar -czf "${tarPath}" -C "${tmpDir}" owner-repo-commit123`);
      const updatedTarBytes = fs.readFileSync(tarPath);

      globalThis.fetch = async (input, init) => {
        if (isGitHubUrl(input)) {
          return new Response(updatedTarBytes, {
            status: 200,
            headers: { 'Content-Type': 'application/x-gzip' },
          });
        }
        return originalFetch(input, init);
      };

      const resyncRes = await app.fetch(
        new Request('https://api.agora.test/api/v1/presentations/github-sync', {
          method: 'POST',
          headers: {
            'x-admin-token': adminSecret,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            presentationId: presId,
            repoUrl: 'https://github.com/my-org/my-presentation',
          }),
        }),
      );

      expect(resyncRes.status).toBe(200);
      const resyncData = (await resyncRes.json()) as {
        presentation: Presentation;
        slides: SlideMetadata[];
      };

      expect(resyncData.presentation.id).toBe(presId);
      expect(resyncData.presentation.revision).toBe('rev-2');
      expect(resyncData.slides).toHaveLength(3);
      expect(resyncData.slides[2]?.title).toBe('Next Steps');

      // 6. Error handling when archive lacks index.html
      fs.unlinkSync(path.join(deckDir, 'index.html'));
      execSync(`tar -czf "${tarPath}" -C "${tmpDir}" owner-repo-commit123`);
      const noIndexTarBytes = fs.readFileSync(tarPath);

      globalThis.fetch = async (input, init) => {
        if (isGitHubUrl(input)) {
          return new Response(noIndexTarBytes, {
            status: 200,
            headers: { 'Content-Type': 'application/x-gzip' },
          });
        }
        return originalFetch(input, init);
      };

      const missingIndexRes = await app.fetch(
        new Request('https://api.agora.test/api/v1/presentations/github-sync', {
          method: 'POST',
          headers: {
            'x-admin-token': adminSecret,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            repoUrl: 'https://github.com/my-org/no-index-repo',
          }),
        }),
      );
      expect(missingIndexRes.status).toBe(400);
      expect(((await missingIndexRes.json()) as { error: string }).error).toContain(
        'index.html presentation entry point',
      );
    } finally {
      globalThis.fetch = originalFetch;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('ingests presentation.html ZIP decks and normalizes to /deck/:id/index.html', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agora-pres-html-zip-'));
    try {
      const deckDir = path.join(tmpDir, 'my-deck');
      fs.mkdirSync(deckDir, { recursive: true });
      fs.writeFileSync(
        path.join(deckDir, 'presentation.html'),
        `<!doctype html><html><head><title>Deck Demo</title></head><body>
          <div class="reveal"><div class="slides">
            <section data-slide-id="s1"><h1>Opening</h1></section>
            <section data-slide-id="s2"><h2>Architecture</h2></section>
          </div></div>
        </body></html>`,
      );
      fs.writeFileSync(path.join(deckDir, 'styles.css'), 'body { color: #fff; }');
      const zipPath = path.join(tmpDir, 'deck.zip');
      execSync(`zip -r "${zipPath}" .`, { cwd: deckDir });
      const zipBytes = fs.readFileSync(zipPath);

      const formData = new FormData();
      formData.append('file', new Blob([zipBytes], { type: 'application/zip' }), 'deck.zip');
      const uploadRes = await app.fetch(
        new Request('https://api.agora.test/api/v1/presentations/upload', {
          method: 'POST',
          headers: { 'x-admin-token': adminSecret },
          body: formData,
        }),
      );
      expect(uploadRes.status).toBe(201);
      const uploaded = (await uploadRes.json()) as {
        presentation: Presentation;
        slides: SlideMetadata[];
        deckUrl: string;
      };
      expect(uploaded.presentation.title).toBe('Deck Demo');
      expect(uploaded.slides).toHaveLength(2);

      const indexRes = await app.fetch(new Request(`https://api.agora.test${uploaded.deckUrl}`));
      expect(indexRes.status).toBe(200);
      const html = await indexRes.text();
      expect(html).toContain('Opening');
      expect(html).toContain('Agora Reveal.js Audience Synchronization Plugin');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('supports rating scale polls, full word cloud lifecycle, and interactive web shells', async () => {
    const presRes = await app.fetch(
      new Request('https://api.agora.test/api/v1/presentations', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          title: 'Interactive Talk',
          slides: [{ id: 's1', title: 'Intro', horizontalIndex: 0, verticalIndex: 0, order: 0 }],
          endingSlideId: 's1',
        }),
      }),
    );
    const pres = (await presRes.json()) as Presentation;

    const sessRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/presentations/${pres.id}/sessions`, {
        method: 'POST',
        headers: adminHeaders,
      }),
    );
    const session = (await sessRes.json()) as PresentationSession & { presenterToken: string };
    const presHeaders = {
      'Content-Type': 'application/json',
      'x-presenter-token': session.presenterToken,
    };

    // Rating scale poll auto-generates options 1..5
    const pollRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/polls`, {
        method: 'POST',
        headers: presHeaders,
        body: JSON.stringify({
          slideId: 's1',
          question: 'How useful is this?',
          type: 'rating',
          ratingScale: { min: 1, max: 5, minLabel: 'Low', maxLabel: 'High' },
          status: 'open',
        }),
      }),
    );
    expect(pollRes.status).toBe(201);
    const poll = (await pollRes.json()) as PollDefinition;
    expect(poll.options).toHaveLength(5);

    const p1 = (await (
      await app.fetch(
        new Request(`https://api.agora.test/api/v1/sessions/${session.id}/join`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ displayName: 'A' }),
        }),
      )
    ).json()) as ParticipantIdentity;
    const p2 = (await (
      await app.fetch(
        new Request(`https://api.agora.test/api/v1/sessions/${session.id}/join`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ displayName: 'B' }),
        }),
      )
    ).json()) as ParticipantIdentity;

    // Reject multi-select on rating poll
    const multiVote = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/polls/${poll.id}/vote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-participant-token': p1.token },
        body: JSON.stringify({ selectedOptionIds: ['4', '5'] }),
      }),
    );
    expect(multiVote.status).toBe(400);

    await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/polls/${poll.id}/vote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-participant-token': p1.token },
        body: JSON.stringify({ selectedOptionIds: ['5'] }),
      }),
    );
    await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/polls/${poll.id}/vote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-participant-token': p2.token },
        body: JSON.stringify({ selectedOptionIds: ['3'] }),
      }),
    );

    // Unrevealed session view hides averageRating from public attendees
    const unrevealedView = (await (
      await app.fetch(new Request(`https://api.agora.test/api/v1/sessions/${session.id}`))
    ).json()) as AudienceSafeSessionView;
    expect(unrevealedView.activePolls[0]?.averageRating).toBeUndefined();

    // Reveal returns averageRating = 4
    const revealRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/polls/${poll.id}/reveal`, {
        method: 'POST',
        headers: presHeaders,
      }),
    );
    expect(revealRes.status).toBe(200);
    const revealed = (await revealRes.json()) as PollResultsSummary;
    expect(revealed.averageRating).toBe(4);

    // Word cloud lifecycle: create, list, submit, close, reopen, reset
    const wcRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/wordclouds`, {
        method: 'POST',
        headers: presHeaders,
        body: JSON.stringify({ slideId: 's1', prompt: 'Describe Agora' }),
      }),
    );
    expect(wcRes.status).toBe(201);
    const wc = (await wcRes.json()) as { id: string };

    const wcListRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/wordclouds`),
    );
    expect(wcListRes.status).toBe(200);
    expect((await wcListRes.json()) as WordCloudAggregate[]).toHaveLength(1);

    const subRes = await app.fetch(
      new Request(
        `https://api.agora.test/api/v1/sessions/${session.id}/wordclouds/${wc.id}/submit`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-participant-token': p1.token },
          body: JSON.stringify({ term: 'Fast!' }),
        },
      ),
    );
    expect(subRes.status).toBe(200);
    const subAgg = (await subRes.json()) as WordCloudAggregate;
    expect(subAgg.prompt).toBe('Describe Agora');
    expect(subAgg.terms).toEqual([{ term: 'fast', count: 1 }]);

    const closeWcRes = await app.fetch(
      new Request(
        `https://api.agora.test/api/v1/sessions/${session.id}/wordclouds/${wc.id}/close`,
        {
          method: 'POST',
          headers: presHeaders,
        },
      ),
    );
    expect(closeWcRes.status).toBe(200);

    const closedSubRes = await app.fetch(
      new Request(
        `https://api.agora.test/api/v1/sessions/${session.id}/wordclouds/${wc.id}/submit`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-participant-token': p2.token },
          body: JSON.stringify({ term: 'Live' }),
        },
      ),
    );
    expect(closedSubRes.status).toBe(400);

    await app.fetch(
      new Request(`https://api.agora.test/api/v1/sessions/${session.id}/wordclouds/${wc.id}/open`, {
        method: 'POST',
        headers: presHeaders,
      }),
    );
    const resetRes = await app.fetch(
      new Request(
        `https://api.agora.test/api/v1/sessions/${session.id}/wordclouds/${wc.id}/reset`,
        {
          method: 'POST',
          headers: presHeaders,
        },
      ),
    );
    expect(resetRes.status).toBe(200);
    const resetAgg = (await resetRes.json()) as WordCloudAggregate;
    expect(resetAgg.totalSubmissions).toBe(0);
    expect(resetAgg.terms).toEqual([]);

    // Verify web shells include word cloud, rating scale, and Q&A controls
    const audHtml = await (
      await app.fetch(new Request(`https://api.agora.test/audience/${session.id}`))
    ).text();
    expect(audHtml).toContain('wordcloud-section');
    expect(audHtml).toContain('rating-scale-row');

    const presHtml = await (
      await app.fetch(
        new Request(
          `https://api.agora.test/projector/${session.id}?token=${encodeURIComponent(session.presenterToken)}`,
        ),
      )
    ).text();
    expect(presHtml).toContain('id="toggle-qa"');
    expect(presHtml).not.toContain('pres-wc-form');
  });

  it('opens deck-authored interactions on slide arrival and retains responses across revisits and restarts', async () => {
    const env = createLocalCloudflareEnv({ adminToken: adminSecret });
    const origin = 'http://localhost';
    const api = `${origin}/api/v1`;
    const send = (
      route: string,
      method = 'GET',
      body?: unknown,
      headers: Record<string, string> = adminHeaders,
    ) =>
      app.fetch(
        new Request(api + route, {
          method,
          headers,
          body: body === undefined ? undefined : JSON.stringify(body),
        }),
        env,
      );

    const deck = await (
      await send('/presentations', 'POST', { title: 'Slide interactions' })
    ).json();
    const deckPath = `/presentations/${deck.id}`;
    const poll = {
      kind: 'poll',
      question: 'Choose "A" & B?',
      options: ['A', 'B'],
      multiple: true,
    } as const;
    const cloud = { kind: 'word-cloud', prompt: 'One word for today?' } as const;
    const rating = {
      kind: 'rating',
      question: 'Rate the talk',
      ratingScale: { min: 0, max: 3, maxLabel: 'Great' },
    };
    const binary = {
      kind: 'poll',
      question: 'More examples?',
      options: ['Yes', 'No'],
      binary: true,
      multiple: false,
    };
    const slides = [
      { id: 'vote', interaction: poll },
      { id: 'terms', interaction: cloud },
      { id: 'questions', isQaSlide: true },
      { id: 'rating', interaction: rating },
      { id: 'binary', interaction: binary },
    ].map((slide, horizontalIndex) => ({
      ...slide,
      title: slide.id,
      horizontalIndex,
      verticalIndex: 0,
      content: 'Slide body',
      format: 'markdown',
    }));
    expect(
      (
        await send(`${deckPath}/editor`, 'PUT', {
          slides: [{ ...slides[0], interaction: { ...poll, options: ['A', 'a'] } }],
        })
      ).status,
    ).toBe(400);
    expect((await send(`${deckPath}/editor`, 'PUT', { slides })).status).toBe(200);

    app = createAgoraWorkerApp({ adminToken: adminSecret });
    const editor = (await (await send(`${deckPath}/editor`)).json()) as { document: DeckDocument };
    expect(
      editor.document.slides.map(({ interaction, isQaSlide }) => interaction ?? isQaSlide),
    ).toEqual([poll, cloud, true, rating, binary]);

    const session = await (
      await send(`${deckPath}/sessions`, 'POST', { status: 'scheduled' })
    ).json();
    const sessionPath = `/sessions/${session.id}`;
    const presenter = { ...adminHeaders, Authorization: `Bearer ${session.presenterToken}` };
    const read = async (): Promise<AudienceSafeSessionView> =>
      (await send(sessionPath, 'GET', undefined, {})).json();
    expect((await read()).activePolls).toEqual([]);

    const start = () => send(`${sessionPath}/start`, 'POST', {}, presenter);
    expect((await start()).status).toBe(200);
    const openedPoll = (await read()).activePolls[0]!;
    expect(openedPoll).toMatchObject({
      question: poll.question,
      status: 'open',
      type: 'multiple-choice',
    });
    expect((await read()).activeWordClouds).toEqual([]);
    const participant = await (await send(`${sessionPath}/join`, 'POST', {})).json();
    const attendee = {
      'Content-Type': 'application/json',
      'x-participant-token': participant.token,
    };
    const vote = () =>
      send(
        `${sessionPath}/polls/${openedPoll.pollId}/vote`,
        'POST',
        {
          selectedOptionIds: ['1', '2'],
        },
        attendee,
      );
    expect((await vote()).status).toBe(200);

    const coordinator = app.getCoordinator(session.id);
    const navigate = (slideId: string, horizontalIndex: number) =>
      coordinator.handleMessage(
        { readyState: 1 } as WebSocket,
        JSON.stringify({
          type: 'slide.changed',
          payload: { slideId, horizontalIndex, verticalIndex: 0 },
        }),
        session.presenterToken,
        env,
      );
    expect(navigate('terms', 1)).toBe(true);
    let view = await read();
    expect(view.activePolls[0]).toMatchObject({
      pollId: openedPoll.pollId,
      status: 'closed',
      totalResponses: 0,
    });
    const activeCloud = view.activeWordClouds[0]!;
    expect(activeCloud).toMatchObject({ prompt: cloud.prompt, status: 'open' });
    expect(
      (
        await send(
          `${sessionPath}/wordclouds/${activeCloud.promptId}/submit`,
          'POST',
          { term: 'Curious' },
          attendee,
        )
      ).status,
    ).toBe(200);

    expect(
      (
        await send(
          `${sessionPath}/slide`,
          'POST',
          { slideId: 'questions', horizontalIndex: 2 },
          presenter,
        )
      ).status,
    ).toBe(200);
    view = await read();
    expect(view.activeWordClouds[0]).toMatchObject({
      status: 'closed',
      terms: [{ term: 'curious', count: 1 }],
    });
    expect(view.slides.find((slide) => slide.id === view.session.currentSlideId)?.isQaSlide).toBe(
      true,
    );
    expect(view.slides.every((slide) => !slide.interaction)).toBe(true);
    expect(
      (
        await send(
          `${sessionPath}/questions`,
          'POST',
          { slideId: 'questions', content: 'How does it work?' },
          attendee,
        )
      ).status,
    ).toBe(201);

    expect(navigate('vote', 0)).toBe(true);
    app = createAgoraWorkerApp({ adminToken: adminSecret });
    view = await read();
    expect(view.session.currentSlideId).toBe('vote');
    expect(view.activePolls).toHaveLength(1);
    expect(view.activePolls[0]).toMatchObject({ pollId: openedPoll.pollId, status: 'open' });
    expect((await vote()).status).toBe(409);
    expect((await send(`${sessionPath}/complete`, 'POST', {}, presenter)).status).toBe(200);
    expect((await read()).activePolls[0]?.status).toBe('closed');

    const fresh = await (await send(`${deckPath}/sessions`, 'POST', {})).json();
    const freshView: AudienceSafeSessionView = await (
      await send(`/sessions/${fresh.id}`, 'GET', undefined, {})
    ).json();
    expect(freshView.activePolls[0]).toMatchObject({ status: 'open', totalResponses: 0 });
    expect(freshView.activePolls[0]?.pollId).not.toBe(openedPoll.pollId);
    const freshPresenter = { ...adminHeaders, Authorization: `Bearer ${fresh.presenterToken}` };
    const freshPath = `/sessions/${fresh.id}`;
    for (const [slideId, type, optionCount] of [
      ['rating', 'rating', 4],
      ['binary', 'binary', 2],
    ] as const) {
      expect((await send(`${freshPath}/slide`, 'POST', { slideId }, freshPresenter)).status).toBe(
        200,
      );
      const current: AudienceSafeSessionView = await (
        await send(freshPath, 'GET', undefined, {})
      ).json();
      const active = current.activePolls.find((p) => p.slideId === slideId);
      expect(active).toMatchObject({ type, status: 'open' });
      expect(active?.options).toHaveLength(optionCount);
    }
  });

  it('supports built-in 2D (4-direction) Reveal.js studio editor, image uploads, and revision carry-forward', async () => {
    const presRes = await app.fetch(
      new Request('https://api.agora.test/api/v1/presentations', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ title: 'Studio 2D Deck' }),
      }),
    );
    expect(presRes.status).toBe(201);
    const pres = (await presRes.json()) as Presentation;

    // 1. Studio page shell
    const editorPageRes = await app.fetch(
      new Request(`https://api.agora.test/admin/editor/${pres.id}`),
    );
    expect(editorPageRes.status).toBe(200);
    const editorPageHtml = await editorPageRes.text();
    expect(editorPageHtml).toContain('2D Slide Grid (4-Direction)');
    expect(editorPageHtml).toContain('deck-preview-frame');

    const missingEditorPage = await app.fetch(
      new Request('https://api.agora.test/admin/editor/missing-id'),
    );
    expect(missingEditorPage.status).toBe(404);

    // 2. Load default 2D editor document
    const getEditorRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/presentations/${pres.id}/editor`, {
        headers: adminHeaders,
      }),
    );
    expect(getEditorRes.status).toBe(200);
    const initialEditor = (await getEditorRes.json()) as {
      document: {
        title: string;
        theme: string;
        slides: Array<{ horizontalIndex: number; verticalIndex: number }>;
      };
    };
    expect(initialEditor.document.slides.length).toBeGreaterThanOrEqual(4);
    expect(initialEditor.document.slides.some((s) => s.verticalIndex > 0)).toBe(true);

    // 3. Upload a slide image
    const pngBase64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString(
      'base64',
    );
    const imgRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/presentations/${pres.id}/deck-assets`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          filename: 'diagram.png',
          contentType: 'image/png',
          base64: pngBase64,
        }),
      }),
    );
    expect(imgRes.status).toBe(201);
    const imgData = (await imgRes.json()) as { relativePath: string; url: string };
    expect(imgData.relativePath).toMatch(/^images\/.*diagram\.png$/);

    // 4. Save compiled 2D Reveal.js deck referencing the uploaded image
    const saveRes = await app.fetch(
      new Request(`https://api.agora.test/api/v1/presentations/${pres.id}/editor`, {
        method: 'PUT',
        headers: adminHeaders,
        body: JSON.stringify({
          title: 'Studio 2D Deck v2',
          theme: 'dracula',
          transition: 'fade',
          slides: [
            {
              id: 'cover',
              title: 'Cover',
              horizontalIndex: 0,
              verticalIndex: 0,
              format: 'markdown',
              content: `# Cover\n\n![Diagram](${imgData.relativePath})`,
              notes: 'Welcome note',
            },
            {
              id: 'topic-a',
              title: 'Topic A',
              horizontalIndex: 1,
              verticalIndex: 0,
              format: 'markdown',
              content: '## Topic A',
            },
            {
              id: 'topic-a-sub',
              title: 'Topic A Deep Dive',
              horizontalIndex: 1,
              verticalIndex: 1,
              format: 'html',
              content: '<h3>Deep Dive</h3>',
            },
            {
              id: 'qa-end',
              title: 'Q&A',
              horizontalIndex: 2,
              verticalIndex: 0,
              format: 'markdown',
              content: '## Ask Questions',
              isQaSlide: true,
            },
          ],
        }),
      }),
    );
    expect(saveRes.status).toBe(200);
    const saved = (await saveRes.json()) as {
      presentation: Presentation;
      slides: SlideMetadata[];
      deckUrl: string;
    };
    expect(saved.presentation.revision).toBe('rev-2');
    expect(saved.slides).toHaveLength(4);
    expect(saved.slides[2]).toMatchObject({
      id: 'topic-a-sub',
      horizontalIndex: 1,
      verticalIndex: 1,
    });
    expect(saved.slides[3]?.isQaSlide).toBe(true);

    // 5. Verify compiled deck HTML and carried-forward image are served on /deck/:id/*
    const deckHtmlRes = await app.fetch(new Request(`https://api.agora.test${saved.deckUrl}`));
    expect(deckHtmlRes.status).toBe(200);
    const deckHtml = await deckHtmlRes.text();
    expect(deckHtml).toContain('/dist/theme/dracula.css');
    expect(deckHtml).toContain('Agora Reveal.js Audience Synchronization Plugin');

    const servedImgRes = await app.fetch(new Request(`https://api.agora.test${imgData.url}`));
    expect(servedImgRes.status).toBe(200);
    expect(servedImgRes.headers.get('content-type')).toBe('image/png');
  });

  it('validates strict github.com hostname in parseGitHubUrl', () => {
    expect(parseGitHubUrl('https://evil.com/github.com/org/repo')).toBeNull();
    expect(parseGitHubUrl('https://github.com/anyulled/agora.git')).toEqual({
      owner: 'anyulled',
      repo: 'agora',
      branch: undefined,
    });
    expect(parseGitHubUrl('github.com/anyulled/agora/tree/main/decks')).toEqual({
      owner: 'anyulled',
      repo: 'agora',
      branch: 'main',
    });
  });

  it('serves syntactically valid inline <script> blocks in authenticated projector HTML', async () => {
    const vm = await import('node:vm');
    const app = createAgoraWorkerApp({ adminToken: 'adm-script-check' });
    const pres = await app
      .fetch(
        new Request('https://api.agora.test/api/v1/presentations', {
          method: 'POST',
          headers: { 'x-admin-token': 'adm-script-check', 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: 'Script Check' }),
        }),
      )
      .then((r) => r.json() as Promise<Presentation>);
    const sess = await app
      .fetch(
        new Request(`https://api.agora.test/api/v1/presentations/${pres.id}/sessions`, {
          method: 'POST',
          headers: { 'x-admin-token': 'adm-script-check', 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'live' }),
        }),
      )
      .then((r) => r.json() as Promise<PresentationSession & { presenterToken: string }>);

    const html = await app
      .fetch(
        new Request(`https://api.agora.test/projector/${sess.id}?token=${sess.presenterToken}`),
      )
      .then((r) => r.text());
    const scriptStartTag = '<script>';
    const scriptStart = html.indexOf(scriptStartTag);
    const scriptEnd =
      scriptStart === -1 ? -1 : html.indexOf('</script>', scriptStart + scriptStartTag.length);
    const inlineScript =
      scriptStart !== -1 && scriptEnd !== -1
        ? html.slice(scriptStart + scriptStartTag.length, scriptEnd)
        : undefined;
    expect(inlineScript).toBeDefined();
    expect(() => new vm.Script(inlineScript!)).not.toThrow();

    const pluginJs = await app
      .fetch(new Request('https://api.agora.test/assets/agora-reveal-plugin.js'))
      .then((r) => r.text());
    expect(() => new vm.Script(pluginJs)).not.toThrow();
    expect(pluginJs).toContain('renderCurrentSlideComponents');
    expect(sess.audienceUrl).toContain(`/audience/${sess.id}`);
    expect(sess.qrCodeDataUrl).toContain('data:image/svg+xml;utf8,');
    expect(decodeURIComponent(sess.qrCodeDataUrl!)).toContain('<path');
    expect(decodeURIComponent(sess.qrCodeDataUrl!)).not.toContain('Agora QR:');

    const audHtml = await app
      .fetch(new Request(`https://api.agora.test/audience/${sess.id}`))
      .then((r) => r.text());
    expect(audHtml).toContain('renderWordClouds(data.activeWordClouds || [], revealedIds, slides)');
    expect(audHtml).toContain("localStorage.getItem('agora-attendee-name')");
    expect(audHtml).toContain("sessionStorage.getItem('agora-participant-token-' + sessionId)");
    const audScriptStart = audHtml.indexOf('<script>');
    const audScriptEnd = audHtml.indexOf('</script>', audScriptStart + 8);
    expect(() => new vm.Script(audHtml.slice(audScriptStart + 8, audScriptEnd))).not.toThrow();

    // Production/custom-secret admin page must NOT leak localDevToken
    const prodAdminHtml = await app
      .fetch(new Request('https://api.agora.test/admin'))
      .then((r) => r.text());
    expect(prodAdminHtml).toContain('const localDevToken = "";');
    const prodAdminStart = prodAdminHtml.indexOf('<script>');
    const prodAdminEnd = prodAdminHtml.indexOf('</script>', prodAdminStart + 8);
    expect(
      () => new vm.Script(prodAdminHtml.slice(prodAdminStart + 8, prodAdminEnd)),
    ).not.toThrow();

    // Localhost with default dev secret auto-enables transparent admin token
    const devApp = createAgoraWorkerApp();
    const devAdminHtml = await devApp
      .fetch(new Request('http://127.0.0.1:8787/admin'))
      .then((r) => r.text());
    expect(devAdminHtml).toContain('const localDevToken = "agora-admin-secret-token";');
    expect(devAdminHtml).toContain('normalizeAdminToken');
  });

  it('enforces Cloudflare Access RS256 JWT verification and split-subdomain routing for admin.agora-room.dev', async () => {
    const keyPair = await crypto.subtle.generateKey(
      {
        name: 'RSASSA-PKCS1-v1_5',
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: 'SHA-256',
      },
      true,
      ['sign', 'verify'],
    );
    const publicJwk = (await crypto.subtle.exportKey('jwk', keyPair.publicKey)) as JsonWebKey & {
      kid?: string;
    };
    publicJwk.kid = 'cf-access-kid-1';

    const toBase64Url = (bytes: Uint8Array) =>
      Buffer.from(bytes)
        .toString('base64')
        .replaceAll('+', '-')
        .replaceAll('/', '_')
        .replaceAll('=', '');

    const signJwt = async (payload: Record<string, unknown>, kid = 'cf-access-kid-1') => {
      const enc = new TextEncoder();
      const headerB64 = toBase64Url(enc.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid })));
      const payloadB64 = toBase64Url(enc.encode(JSON.stringify(payload)));
      const signingInput = `${headerB64}.${payloadB64}`;
      const sig = await crypto.subtle.sign(
        'RSASSA-PKCS1-v1_5',
        keyPair.privateKey,
        enc.encode(signingInput),
      );
      return `${signingInput}.${toBase64Url(new Uint8Array(sig))}`;
    };

    const teamDomain = 'agora-room.cloudflareaccess.com';
    const aud = '93bf3a5a168938684b852691c9390b5647fc784cbf269b8221c76a4ee57c849c';
    const accessEnv = {
      ENVIRONMENT: 'production',
      PUBLIC_ORIGIN: 'https://agora-room.dev',
      ADMIN_ORIGIN: 'https://admin.agora-room.dev',
      CF_ACCESS_TEAM_DOMAIN: teamDomain,
      CF_ACCESS_AUD: aud,
    };

    const accessApp = createAgoraWorkerApp({
      jwksFetch: async (input) => {
        const reqUrl =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (reqUrl === `https://${teamDomain}/cdn-cgi/access/certs`) {
          return new Response(JSON.stringify({ keys: [publicJwk] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response('Not found', { status: 404 });
      },
    });

    // 1. Split-subdomain redirects
    const pubAdminRedirect = await accessApp.fetch(
      new Request('https://agora-room.dev/admin?tab=decks'),
      accessEnv,
    );
    expect(pubAdminRedirect.status).toBe(302);
    expect(pubAdminRedirect.headers.get('location')).toBe(
      'https://admin.agora-room.dev/admin?tab=decks',
    );

    const adminRootRedirect = await accessApp.fetch(
      new Request('https://admin.agora-room.dev/'),
      accessEnv,
    );
    expect(adminRootRedirect.status).toBe(302);
    expect(adminRootRedirect.headers.get('location')).toBe('https://admin.agora-room.dev/admin');

    // Public landing page on agora-room.dev remains open without Access JWT
    const pubHome = await accessApp.fetch(new Request('https://agora-room.dev/'), accessEnv);
    expect(pubHome.status).toBe(200);
    expect(await pubHome.text()).toContain('href="https://admin.agora-room.dev/admin">Admin login');

    // 2. Reject missing/invalid JWT and reject default dev token in Cloudflare Access mode
    const unauthAdmin = await accessApp.fetch(
      new Request('https://admin.agora-room.dev/admin'),
      accessEnv,
    );
    expect(unauthAdmin.status).toBe(401);

    const defaultTokenBypassAttempt = await accessApp.fetch(
      new Request('https://admin.agora-room.dev/api/v1/presentations', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-token': 'agora-admin-secret-token',
        },
        body: JSON.stringify({ title: 'Bypass Attempt' }),
      }),
      accessEnv,
    );
    expect(defaultTokenBypassAttempt.status).toBe(401);

    const nowSec = Math.floor(Date.now() / 1000);
    const wrongAudJwt = await signJwt({
      iss: `https://${teamDomain}`,
      aud: ['wrong-aud'],
      exp: nowSec + 3600,
      email: 'anyulled@gmail.com',
    });
    const wrongAudRes = await accessApp.fetch(
      new Request('https://admin.agora-room.dev/admin', {
        headers: { 'Cf-Access-Jwt-Assertion': wrongAudJwt },
      }),
      accessEnv,
    );
    expect(wrongAudRes.status).toBe(401);

    // 3. Valid Cloudflare Access JWT grants seamless access to /admin, /admin/editor/:id, and admin APIs
    const validJwt = await signJwt({
      iss: `https://${teamDomain}`,
      aud: [aud],
      exp: nowSec + 3600,
      nbf: nowSec - 10,
      sub: 'user-123',
      email: 'anyulled@gmail.com',
    });

    const authedAdminRes = await accessApp.fetch(
      new Request('https://admin.agora-room.dev/admin', {
        headers: { 'Cf-Access-Jwt-Assertion': validJwt },
      }),
      accessEnv,
    );
    expect(authedAdminRes.status).toBe(200);
    const authedAdminHtml = await authedAdminRes.text();
    expect(authedAdminHtml).toContain('Signed in via Cloudflare Access as');
    expect(authedAdminHtml).toContain('anyulled@gmail.com');
    expect(authedAdminHtml).toContain('const publicOrigin = "https://agora-room.dev";');

    const createdPres = await accessApp
      .fetch(
        new Request('https://admin.agora-room.dev/api/v1/presentations', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Cf-Access-Jwt-Assertion': validJwt,
          },
          body: JSON.stringify({ title: 'Access Protected Deck' }),
        }),
        accessEnv,
      )
      .then((r) => {
        expect(r.status).toBe(201);
        return r.json() as Promise<Presentation>;
      });

    const editorRes = await accessApp.fetch(
      new Request(`https://admin.agora-room.dev/admin/editor/${createdPres.id}`, {
        headers: { 'Cf-Access-Jwt-Assertion': validJwt },
      }),
      accessEnv,
    );
    expect(editorRes.status).toBe(200);
    const editorHtml = await editorRes.text();
    expect(editorHtml).toContain('anyulled@gmail.com');
    expect(editorHtml).toContain(`https://agora-room.dev/deck/${createdPres.id}/index.html`);

    const launchedSess = await accessApp
      .fetch(
        new Request(
          `https://admin.agora-room.dev/api/v1/presentations/${createdPres.id}/sessions`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Cf-Access-Jwt-Assertion': validJwt,
            },
            body: JSON.stringify({ status: 'live' }),
          },
        ),
        accessEnv,
      )
      .then((r) => {
        expect(r.status).toBe(201);
        return r.json() as Promise<PresentationSession>;
      });
    expect(launchedSess.audienceUrl).toBe(`https://agora-room.dev/audience/${launchedSess.id}`);
  });
});
