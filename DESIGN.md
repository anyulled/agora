# Design: Agora

The locked system. Every Hallmark run reads this first and pages share it. Change it on purpose; the file is the rule.

## System
- Genre: modern-minimal
- Shape of the first page: Conversational FAQ (Stage hero with live 16:9 slide stage)
- Theme: Custom Indigo Studio (Plus Jakarta Sans + JetBrains Mono, light+dark, Indigo + Warm Coral/Terracotta + Amber)
- Axes: light+dark/grotesk-sans/cool-triadic · posture: committed

## Tokens
`apps/web/src/styles/tokens.css` is the source of truth. The roles:
```css
:root {
  --color-paper: oklch(97.5% 0.006 264); --color-paper-2: oklch(93.8% 0.014 264); --color-paper-3: oklch(99.5% 0.003 264);
  --color-ink: oklch(17% 0.024 264); --color-ink-2: oklch(32% 0.022 264); --color-muted: oklch(47% 0.02 264); --color-rule: oklch(85% 0.018 264);
  --color-accent: oklch(49% 0.22 264); --color-teal: oklch(54% 0.14 172); --color-accent-2: oklch(80% 0.15 78); --color-accent-ink: oklch(98.5% 0.004 264); --color-focus: oklch(49% 0.22 264);
  --color-plate: oklch(18% 0.032 264); --color-plate-ink: oklch(96.5% 0.006 264);
  --font-display: "Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif;
  --font-body: "Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif;
  --font-outlier: "JetBrains Mono", ui-monospace, monospace;
  --radius-card: 14px; --radius-sm: 8px; --radius-pill: 999px; --rule-hair: 1px; --rule-bar: 2px;
}
```
Dark mode (`html.dark`) re-derives paper (`14%` L), elevated surfaces (`+4%` L per step), ink (`95%` L), indigo accent (`58%` L, `0.20` chroma), and teal (`68%` L) on the same hues.

## Controls
- Primary: `--color-accent` fill with `--color-accent-ink` · `8px` radius · `48px` (marketing) / `36–44px` (app screens)
- Secondary: `1px` `--color-rule` border, `--color-paper-3` fill · same radius and height

## Motion
- Character: brisk (`--ease-out: cubic-bezier(0.16, 1, 0.3, 1)`, `--dur-micro` 120ms, `--dur-short` 220ms); under reduced motion everything ends at once.

## Exports
`apps/web/src/styles/tokens.css` in this project.
