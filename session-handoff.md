# Agora Session Handoff

## Verified Now
- **Cloudflare Access & Split-Subdomain Production Setup (`agora-room.dev` + `admin.agora-room.dev`)**:
  - Cloudflare Worker Custom Domains attached: `https://agora-room.dev` (public attendee/presenter/projector views) and `https://admin.agora-room.dev` (Cloudflare Access-protected Admin Console & 2D Studio); `workers.dev` disabled (`workers_dev = false`).
  - Cloudflare Zero Trust organization `agora-room.cloudflareaccess.com` provisioned with Email One-Time PIN IdP, reusable `Allow Agora Admins` (`anyulled@gmail.com`, `anyulled@barcelonajug.org`) and `Allow Agora Service Tokens` policies, and Self-Hosted Access Application on `admin.agora-room.dev`.
  - Worker (`apps/worker/src/cloudflare-access.ts`, `apps/worker/src/index.ts`) cryptographically verifies RS256 `Cf-Access-Jwt-Assertion` tokens against Cloudflare JWKS, redirects `agora-room.dev/admin*` to `admin.agora-room.dev`, and emits `https://agora-room.dev/audience/:sessionId` QR codes and session links when started from `admin.agora-room.dev`.

## Changed
- `apps/worker/src/cloudflare-access.ts`: Web Crypto RS256 Cloudflare Access JWT verifier + JWKS cache.
- `apps/worker/src/index.ts`, `apps/worker/src/web-shells.ts`, `apps/worker/src/editor-shell.ts`: Split-subdomain routing, Access identity UI, and `PUBLIC_ORIGIN` session/deck URL generation.
- `infrastructure/cloudflare/wrangler.toml`: Disabled `workers_dev`, configured Access & origin vars, removed hardcoded `ADMIN_TOKEN`.
- `tests/integration/worker-api.test.ts`: Added RS256 Cloudflare Access JWT & split-subdomain integration test.
- `agent-progress.md`, `session-handoff.md`: Recorded Session 046 details.

## Broken or Unverified
- None. (GitHub OAuth and Google OAuth providers can be added anytime in Cloudflare Zero Trust -> Settings -> Authentication -> Login methods using callback `https://agora-room.cloudflareaccess.com/cdn-cgi/access/callback`.)

## Next Best Step
- Merge `feat/cloudflare-access-admin` to `main` and verify live traffic on `https://agora-room.dev` and `https://admin.agora-room.dev`.

## Reproducer and Verification
```bash
./init.sh
pnpm run verify
pnpm run harness:victory
```
