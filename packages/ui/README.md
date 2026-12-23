# @beavent/ui

Design tokens for web and React Native, identity **Jacaranda** (docs/design/beavent/DESIGN_TOKENS.md): colours
(light/dark, ivory canvas, violet primary, champagne accent, the brand `gradient`), spacing, radii, elevation, the type
roles (Fraunces display, Instrument Sans for the rest) and typography rules per script. Token names are stable;
`tokens.css` is generated (`npm run generate -w @beavent/ui`) and a test fails if it is stale.

- **Ethiopic text** (Amharic, Tigrinya): Noto Sans Ethiopic, line height 1.7 (headings 1.5; Latin 1.45), never below
  14 px. Use `scriptOf(language)` from `@beavent/i18n` to choose.
- **Web**: `@import "@beavent/ui/tokens.css"` — CSS variables, Tailwind utilities (`bg-surface`, `text-fg`,
  `bg-brand-gradient`, `text-on-gradient`, `shadow-raised` …) and `bv-type-*` role classes.
- **React Native**: use the numbers directly (`space[4]`, `textStyle("body", "Ethi")`, `gradient.colors`,
  `...elevation.sticky`).
- **Contrast**: `contrastPairs` lists every allowed foreground/background pair (white on each gradient stop included);
  the package test checks them in both schemes.
- **Low-end Android budget** (`performanceBudget`): ≤ 4 MB mobile bundle, ≤ 3 s cold start on a 2 GB device,
  ≤ 200 KB first-load JS per web route, LCP ≤ 4 s on slow 3G, 320 px image variants in lists, virtualized long lists.

Components live in `@beavent/native` (React Native) and `apps/web/src/components` (web).
