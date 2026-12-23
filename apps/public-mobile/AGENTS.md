This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

Use `bunx` instead of `npx` if the project uses bun (`bun.lock` present).

```bash
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add — resolves SDK-compatible versions
npx expo start              # start the dev server
npx expo lint               # lint
npx tsc --noEmit            # typecheck
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

Run lint and typecheck before declaring any task done.

## Navigation & Routing

- Use **Expo Router** for all navigation. Routes live in `src/app/` — every file there is a screen, `_layout.tsx` files define navigators. Keep non-route code (components, hooks, utils) outside `src/app/`.
- Import `Link`, `router`, and `useLocalSearchParams` from `expo-router`.
- Docs: https://docs.expo.dev/router/introduction.md

## Building with EAS

Use EAS to build, sign, and submit the app in the cloud (`eas build`, `eas submit`) and to ship over-the-air updates (`eas update`) — no local Xcode or Android Studio required. Run EAS CLI as `bunx eas-cli <command>` in Bun projects, or `npx eas-cli@latest <command>` otherwise; substitute that for bare `eas` in docs examples.
Docs: https://docs.expo.dev/eas/index.md

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `npx expo run:ios|android` locally, or `eas build --profile development`.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md

## Beavent UI/UX design standard (mandatory)

Every screen follows the Beavent design system: read the root [`AGENTS.md`](../../AGENTS.md) and
[`docs/design/beavent/AI_AGENT_DESIGN_INSTRUCTIONS.md`](../../docs/design/beavent/AI_AGENT_DESIGN_INSTRUCTIONS.md)
first.

- Build screens from `@beavent/native` (shared with the business app; source in `packages/native/src/ui`: `Text`, `Button`, `TextField`, `Screen`, `Section`, `ListRow`,
  `OptionRow`, `SwitchRow`, `Group`, `Chip`, `StatusLabel`, `TimeSlot`, `RatingInline`, `StickyActionBar`, `CodeCells`, `Banner`, `EmptyState`, `Skeleton`, `DualLine`, `Icon`, `IconButton`, `BottomSheet`, `SearchField`, `ScopeTabs`). The identity is **Jacaranda**: the primary button is the brand gradient (one per screen, white text, never on a gradient band), solid violet `primary` for selection and links, champagne `accent` at most once. Colours, language, display
  preferences and the resolved theme come from `useApp()` (`packages/native/src/app-context.tsx`).
- Values come from `@beavent/ui` (spacing `space`/`layout`, `radius`, `size`, type roles). No hex colours, raw font
  sizes or off-scale spacing in screens; `Text` refuses font/colour styles by type.
- Format money with `@beavent/money` `formatDisplay`, dates and times with `@beavent/calendar`
  (`formatDualDate`, `formatDualTime` — international time is 12-hour; partner tools use 24-hour
  `formatStandardTime`).
- Fonts are bundled and loaded by `useBeaventShell()` (`packages/native/src/constants/fonts.ts`): Instrument Sans, Fraunces (display roles) and Noto Sans Ethiopic (Ge'ez). Import weights by subpath, never a package's main entry, which bundles every weight. Icons are Lucide through `Icon` (add new ones to `packages/native/src/ui/icon.tsx`, imported one by one). Haptics only through `selectionFeedback()` from `@beavent/native`.
- `npm run bundle:check` keeps the Hermes bundle within `performanceBudget.mobileBundleKb` (CI runs it).
- The web build is server-rendered: nothing that depends on the device (language, theme, clock) may render before
  `useApp().ready` (the root layout already waits), or hydration fails.
