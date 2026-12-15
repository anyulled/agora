# Agora Session Handoff

## Verified Now

- All ~4,080 lines of inline HTML/CSS/JS template strings in `apps/worker/src/` have been replaced by `@agora/web` (`apps/web`) built on Vite 7, React 19, Tailwind CSS v4, and compact `shadcn/ui` components.
- Adaptive `system` / `light` / `dark` theming with manual `ThemeToggle` and anti-FOUC `<head>` initialization is active across Landing, Admin, 2D Studio, Audience, Audience 404, Projector Stage, and Public Projector HUD.
- `pnpm dev` (`scripts/local-api.mjs`) serves live Vite React Fast Refresh + Tailwind v4 HMR alongside local D1/R2/Durable Object emulation and `/api/v1/sessions/:id/ws` WebSockets on a single port.
- Production Vite builds emit `/assets/ui/agora-ui.css` (~8.0 kB gzip), `/assets/ui/entry-client.js` (~144 kB gzip), and `/assets/agora-reveal-plugin.js` (~5.0 kB gzip) into `apps/worker/public/assets/` for Cloudflare Workers Static Assets.
- Canonical verification (`./init.sh`, `pnpm run format:check`, `pnpm run lint`, `pnpm run typecheck`, `pnpm run build`, all 16 test suites / 244 tests, and `pnpm run harness:victory`) passed with zero errors.

## Changed

- Added `apps/web` (`@agora/web`) containing compact `shadcn/ui` primitives, `ThemeProvider` / `ThemeToggle`, all 8 React views, isomorphic SSR (`renderAgoraPageHtml`) + client hydration (`entry-client.tsx`), Vite-compiled `agora-reveal-plugin.ts`, and `web-ui.test.tsx`.
- Replaced raw HTML/CSS/JS template literals in `apps/worker/src/web-shells.ts`, `apps/worker/src/editor-shell.ts`, `apps/worker/src/projector-stage.ts`, and `apps/worker/src/index.ts` with `@agora/web` SSR calls.
- Enabled single-port Vite HMR in `scripts/local-api.mjs` and added `pnpm run build` to `init.sh`.

## Broken or Unverified

- Remote Cloudflare production deployment has not been triggered on this branch (`migrate_vinext_cloudflare` is local).

## Next Best Step

- Run `AGORA_API_PORT=18887 pnpm dev` and inspect the new compact UI and light/dark/system theme toggle across `/`, `/admin`, `/admin/editor/:id`, `/audience/:id`, and `/projector/:id`, or open a PR to deploy to Cloudflare Workers.

## Reproducer

- Run `AGORA_API_PORT=18887 pnpm dev`, then open `http://127.0.0.1:18887/` and `http://127.0.0.1:18887/admin`.
- Edit any `.tsx` file under `apps/web/src/views/` to verify instant Vite HMR without losing local D1/DO session state.
- Run `./init.sh`, `pnpm run format:check`, `pnpm run lint`, and `pnpm run harness:victory`.
