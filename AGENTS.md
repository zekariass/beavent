# Beavent — instructions for coding agents

Beavent is one platform for booking services (Fresha-like) and selling events (Eventbrite-like), Ethiopia first.
Start with [`README.md`](README.md) (layout, commands, conventions) and [`docs/README.md`](docs/README.md) (design
and plan). Each app may add its own `AGENTS.md` (e.g. [`apps/public-mobile/AGENTS.md`](apps/public-mobile/AGENTS.md) for Expo SDK 58 rules);
read it before changing that app.

## MANDATORY BEAVENT UI/UX STANDARD

This applies to **every** Beavent UI — `apps/public-mobile/` (consumer app), `apps/business-mobile/` (business app), `apps/web/` (the one web platform:
public site, business and organizer console, admin console), and any future frontend — whenever you create, modify, refactor or review it. It is not
optional styling advice. **Do not invent a visual style.**

1. **Read and follow [`docs/design/beavent/`](docs/design/beavent/)** before writing UI code. The detailed agent
   rules, checklists and component APIs are in
   [`docs/design/beavent/AI_AGENT_DESIGN_INSTRUCTIONS.md`](docs/design/beavent/AI_AGENT_DESIGN_INSTRUCTIONS.md). The Figma source of the
   current identity is file `ttcEyPmF5esNsfsCeNl0s0`; the implementation spec, frame index and plan are copied in
   [`docs/design/figma-v2/`](docs/design/figma-v2/).
2. **Brand direction: Jacaranda — ivory canvas, violet gradient, champagne accent** (owner decision, 23 Dec 2026).
   - Ivory `background`, warm neutrals, white `surfaceRaised` for fields, sheets and bars; midnight (`#1A1B2E`) only as the supporting dark.
   - **The brand gradient** (violet to magenta, `gradient` in `@beavent/ui`, `bg-brand-gradient` on the web) is **rationed**: the one
     main button of a screen, the active tab pill, featured/event bands, the logo and app icon. **White text and icons on it**
     (`onGradient`). **One gradient primary button per screen; never a gradient button on a gradient band** (use the secondary
     button there). No gradient text, borders, card or page backgrounds.
   - Solid violet `primary` (`#6E2FB3` light / `#C3A6FF` dark) is for links, selection, focus and toggles.
   - Champagne `accent` at most once per screen. No new brand colours, no emerald or orange primaries.
3. **Use the design tokens only** — `@beavent/ui` (`packages/ui/src/index.ts`) is the single source of truth.
   - Venue and price wording (prices, durations, opening hours, policy sentences) comes from `@beavent/venue`, shared by web and mobile.
   - React Native: build screens from `@beavent/native` (`packages/native/src/ui`, shared by both mobile apps: `Text`, `Button`, `IconButton`, `TextField`,
     `CodeCells`, `Screen`, `Section`, `ListRow`, `OptionRow`, `SwitchRow`, `Switch`, `Group`, `Chip`, `StatusLabel`, `TimeSlot`, `RatingInline`,
     `StickyActionBar`, `Banner`, `EmptyState`, `Skeleton`, `DualLine`, `Icon`, `BottomSheet`, `SearchField`, `ScopeTabs`, `PreferencesSections`,
     `BeaventTabs`; shell: `AppProvider`, `useBeaventShell`); colours come from `useApp().colors`.
   - Web: `@import "@beavent/ui/tokens.css"` gives Tailwind utilities (`bg-background`, `bg-surface`, `bg-raised`, `text-fg`,
     `text-fg-muted`, `border-border`, `border-border-strong`, `bg-primary`, `text-on-primary`, `bg-primary-subtle`, `bg-brand-gradient`,
     `text-on-gradient`, `bg-midnight`, `shadow-raised`, `text-danger` …) and type-role classes (`bv-type-display`, `bv-type-headline`,
     `bv-type-title1`, `bv-type-title2`, `bv-type-body`, `bv-type-label`, `bv-type-caption` …). Never hard-code hex colours, pixel font sizes or off-scale spacing.
   - New tokens or component variants need a reusable reason and go into the design system first (§10 of the agent
     instructions), never into one screen.
4. **Follow the 14 design decisions DD1–DD14** in
   [`DESIGN_PHILOSOPHY.md` §7](docs/design/beavent/DESIGN_PHILOSOPHY.md#7-design-decisions). Highlights: Jacaranda identity (DD1, revised 23 Dec 2026); tabs
   Explore · Saved · Bookings · Account (DD2); details and flows cover the tab bar (DD3); all-in prices (DD6); dual
   Ethiopian/international time (DD7); no uppercase (DD8); cards only for image-led tappable objects, rows with dividers
   otherwise (DD9); sign-in inline when needed with a phone code (DD10); Fraunces + Instrument Sans + Noto Sans Ethiopic (DD11); rails need ≥ 3 items (DD12); the
   business app has its own tab set (DD13).
5. **Typography:** type roles only. **Fraunces** (SemiBold) for `display`/`headline`, **Instrument Sans** for everything else, Noto Sans Ethiopic for Ge'ez.
   Display type up to **32 px in the apps** (once per screen, the screen title); 44 px for web marketing headings; a **64 px display only on the web
   landing hero**. Weights 400/500/600. Ge'ez text gets line height 1.7 (headings 1.5) and is never below 14 px — the `Text` component and
   the `bv-type-*` classes do this for you. No uppercase or italics as hierarchy; letter-spacing only where a role defines it.
6. **Icons: Lucide**, 1.75 stroke — the `Icon` component on mobile (`lucide-react-native`), `apps/web/src/components/Icon.tsx` on the web (`lucide-react`).
7. **Layout:** 16 px gutters on phones, 32 px between sections, 12 px title-to-content; one primary action per
   screen; 48 dp touch targets; safe areas respected. Radii 4/6/10/14/20/full; elevation only for things that float (raised, sticky, overlay), never with a border.
8. **Avoid generic AI-generated UI:** no cards around everything, card-in-card, gradients outside the brand moments, decorative shadows,
   border + shadow together, badge rows, icon-per-fact rows, emoji in UI copy, stock-looking imagery, dashboards on consumer
   screens, oversized headings.
9. **Localisation is built in, not added later:** every string from `@beavent/i18n` (Amharic and English required);
   money via `@beavent/money` (`formatDisplay`, never `.00` in lists, never hard-coded currency symbols); dates and
   times via `@beavent/calendar` (`formatDualDate`, `formatDualTime`, in the location's time zone); landmark-first
   addresses; given name first, "father's name" not "surname"; RTL-safe styles (`start`/`end`, not `left`/`right`).
10. **Accessibility:** contrast pairs from `contrastPairs` only (tested in `packages/ui`; white on every gradient stop is one of them); translated labels on
    icon-only controls (`IconButton` requires one); 48 dp touch targets; visible focus; colour never the only signal; 200 % font scale works.
11. **Every state is designed:** loading (skeleton), empty, error with retry, offline, signed out, success.
12. **Test light and dark, Amharic and English, phone and desktop widths, and do visual QA on rendered screens**:
    run the stack and `npm run visual -w @beavent/e2e` (screenshots in `tools/e2e/test-results/visual/`), look at
    them, fix what's wrong. A UI is not done because it compiles.
13. **Dependencies:** approved and installed — `expo-haptics`, Noto Sans Ethiopic, `@expo-google-fonts/fraunces`, `@expo-google-fonts/instrument-sans`,
    `lucide-react-native` + `react-native-svg`, `lucide-react`, `expo-linear-gradient`, `expo-calendar` (consumer app only: the phone's own add-event screen, no calendar read access); chosen, to install with `npx expo install` in the task that
    builds their screen — `expo-maps` (mobile) and MapLibre GL JS (web) for maps, `expo-brightness` (ticket pass), `expo-camera` (check-in).
    Anything else needs approval first. Owner decisions (placeholder logo, English "Bookings" label in Amharic, 12-hour time,
    the 23 Dec 2026 Jacaranda identity): `DESIGN_PHILOSOPHY.md` §8.
14. **Bundle budget:** `npm run bundle:check -w @beavent/public-mobile` must pass (CI runs it).
15. **Frames once marked "proposed"** (M-AC-12 Help, W-BC-25/26, A-22/23) and the event-vendor frames V-01 to V-10 are built since
    (December 2026). The web event-vendor frames WV-01 to WV-22 (public site, customer account, business and admin consoles)
    were drawn after the code and are the reference for those screens. Screens with no Figma frame follow the written standard.

If the docs don't answer a question, use the closest documented pattern and record the gap (agent instructions §12);
never fill it with a new style.

## Other conventions

- Money is integer minor units + currency; time is UTC + IANA zone; tenant data carries `org_id` (README).
- Pull requests follow [`.github/pull_request_template.md`](.github/pull_request_template.md) and doc 07 §2.
- Several sessions may work in this repository at once: never reset, clean, stash, unstage or overwrite changes you
  did not make; commit only when asked.
