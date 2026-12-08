# Agora Session Handoff

## Verified Now

- Production branding is live on agora-room.dev. Open the homepage in a new Chrome tab to verify the logo in the header and the favicon beside the tab title.

- Run `pnpm dev`, then open `http://127.0.0.1:8787/` to see the Agora SVG logo. Confirm `/favicon.svg` returns the icon and the Admin HTML links to it. Verified at desktop, phone, and 16 px favicon sizes.

- In the production Bizum projector, refresh and press Down from Non-functional Requirements to reach its dedicated poll. Verified the rehearsal results inline: Reliability 4, Latency 3, Security 2, Scalability 1. New sessions start with fresh poll data.

- The live Identify functional requirements cloud contains 25 sample words. The production projector fits all 25 in three rows at 1175×925. Refresh an existing projector tab to load the updated deck script.

- The projector toolbar uses a question-mark icon for Q&A and a people icon for the join QR. Q and J still toggle the panels. The toolbar omits visible shortcut letters.

- Both hosted projector views render word-cloud results inline on their associated slide. The read-only projector no longer renders a word-cloud modal. Refresh open projector tabs after Cloudflare picks up the deployment.

- Projected slides without a configured poll show their authored content. Verified the Non-functional Requirements slide on production after updating the deck script to v3.

- Production projector uses Q for Q&A, J for Join QR, and a labeled stop icon for End session. Refresh an already-open projector tab to load the new controls.

- Presenter stage shows the live session word cloud inline on Identify functional requirements. Deployed Worker `841e8a7f-04b1-4ed6-b8d7-04939ff8a2f2` and verified all five terms in a separate production preview. Refresh an already-open presenter tab to load the updated script.

- Production Worker `badd3b4f-ae44-4189-8ab6-49ee6ffed0c6` passed the live projector walkthrough. An attendee question appeared in Q&A, and the attendee followed a keyboard-driven slide change. The test session was ended.

- Missing audience sessions render an HTML 404. Reproduce locally with `pnpm dev`, then open `http://127.0.0.1:8787/audience/missing-session` and follow the link back to the join form. The corresponding API route still returns JSON.

- 2D Studio saves slide-authored Q&A, word clouds, and single-choice, multiple-choice, binary, and rating polls.
- Synced presenter navigation opens the current slide's interaction and closes the previous one. Revisits keep responses. Session tests cover scheduled startup, repeat visits, fresh sessions, and a Worker restart using the local emulator.
- The browser walkthrough verified Studio launch, the projector QR shortcut, synchronized keyboard navigation, reload continuity, question selection and moderation, and session completion.

- `./init.sh` and `pnpm run verify` passed 239 tests and all three victory layers. The SQLite migration chain preserved a legacy slide and stored the new metadata.

## Changed

- Route each live session and WebSocket to its named SQLite Durable Object. The Worker and local emulator share one live-session schema.

- Added migration `infrastructure/cloudflare/migrations/0003_slide_interactions.sql` and local upgrade support.
- Admin and Studio launch the authenticated projector directly. Use keyboard navigation, J for the join QR, and Q to open Q&A. Public projector links remain read-only.

## Broken or Unverified

- Sessions lost before this fix need to be restarted from Admin.

## Next Best Step

- Use a fresh live session from Admin to reproduce the production walkthrough.

## Reproducer

- Run `./init.sh` and `pnpm run verify`.
- Run `pnpm exec vitest run tests/integration/worker-api.test.ts -t 'opens deck-authored'` for the focused regression.
- Run `pnpm dev`, open `http://127.0.0.1:8787/admin`, and start a live session. On the projector, press J to show the join QR and Escape to close it, use arrow keys to advance, and press Q after an attendee submits a question. Select the question to show it on stage.
