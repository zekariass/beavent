# Toolchain alignment with Expo SDK 58

`npx expo install --check` (run in `apps/public-mobile` and `apps/business-mobile`) compares the installed packages with
the versions Expo SDK 58.1 was tested with (`node_modules/expo/bundledNativeModules.json`). Status on 8 Dec 2026.

## Why the versions are what they are

There is no deliberate pin. No root `overrides`, no `.nvmrc` rule beyond Node 26. The newer react, reanimated,
worklets and gesture-handler versions came in with one Dependabot "minor-and-patch group" pull request (commit
`6932b91`); `typescript` 7 was chosen for the whole repository (13 workspaces use `^7` or `~7.0.2`; `tsc` is the native
compiler). Expo's list is "tested with", not a hard requirement: the peer ranges of the packages allow the newer
versions (`react-native` 0.88 needs `react ^19.3.0`; reanimated 4.8 needs `react-native 0.87 - 0.89` and
`react-native-worklets 0.14.x`).

## Status per package

| Package | Installed | Expected | Aligned? | Why / evidence |
|---|---|---|---|---|
| `expo` | 58.1.0 | ~58.1.1 | yes (patch) | same SDK line |
| `@expo/ui` | 58.0.30 | ~58.1.0 | yes (patch) | same SDK line |
| `expo-router` | 58.0.33 | ~58.0.34 | yes (patch) | same SDK line |
| `expo-notifications` (public) | 58.1.10 | ~58.1.11 | yes (patch) | same SDK line |
| `expo-file-system` (business) | 58.0.15 | ~58.0.16 | yes (patch) | same SDK line |
| `react`, `react-dom` | 19.3.1 | 19.3.0 | no, deliberately | see below |
| `react-native-reanimated` | 4.8.0 | 4.7.1 | no, decision for the owner | see below |
| `react-native-worklets` | 0.14.0 | 0.13.0 | no, decision for the owner | must move together with reanimated |
| `react-native-gesture-handler` | 3.5.0 | ~3.3.0 | no, decision for the owner | see below |
| `typescript` | 7.0.2 | ~6.0.3 | no, deliberately | see below |

The patch drifts are committed (lockfile updated through `npx expo install`). With them: `npx turbo run typecheck lint
test build --force` is green (29 of 29 tasks) and `npm run bundle:check` passes for both apps (about 2.06 MB gzip of 4 MB).

## The big drifts: what was tested

I tried the "everything as Expo expects, except typescript" set (react and react-dom 19.3.0, reanimated 4.7.1, worklets
0.13.0, gesture-handler ~3.3.0) in both apps. Result: **it is green** (typecheck, lint, test, build: 29 of 29;
bundle check 2.00 MB gzip for both apps). It was **not committed**, because:

- npm cannot move to it from the current lockfile: `npm install` stops with `ERESOLVE` (reanimated 4.7.1 needs
  worklets 0.13.x while the locked expo-router tree pulls 4.8.0). The only way I found was deleting
  `package-lock.json` and resolving from scratch, which rewrites about 9,500 lockfile lines (every transitive
  dependency floats). That is a separate, reviewable change, not something to mix with a patch bump.
- Dependabot will propose the newer versions again next week unless its group ignores them.
- Nothing here can prove native behaviour. reanimated, worklets and gesture-handler have native parts, and JS and native
  versions must match exactly. A Metro bundle and unit tests do not exercise them. No real device was available, so
  none of this ran on a phone.

### react and react-dom 19.3.1 vs 19.3.0

- `apps/web` also uses 19.3.1. With npm workspaces the installed tree has the root `node_modules/react` at 19.3.0
  (pulled by `@tanstack/react-query` in `packages/api-client` and other root dependants) and a nested 19.3.1 in each app.
  Expo's Metro resolves a single copy for the app: the exported Android bundle contains exactly one React (`version = "19.3.1"`),
  so there is no duplicate-React hazard in the mobile bundle. Jest and `tsc` in the shared packages resolve the root 19.3.0
  (types only differ in patch level).
- React Native 0.88's embedded renderer is 19.3.0 and has no exact-version check against `react` (checked in
  `ReactFabric-dev.js`); `react-native` accepts `^19.3.0`. 19.3.1 is a patch release. Risk: low.
- Aligning the apps to 19.3.0 forces `apps/web` to choose: stay on 19.3.1 (then the hoisted tree still has two copies) or
  drop to 19.3.0 too. There is no reason for the web app to move.

### reanimated 4.8.0, worklets 0.14.0, gesture-handler 3.5.0

- Used in a single file (`packages/native/src/ui/feedback.tsx`) plus indirectly through Expo Router and the bottom sheet.
- Expo Go for SDK 58 contains the native versions Expo lists (reanimated 4.7.1, worklets 0.13.0). **Running these apps in
  Expo Go with the newer JS versions can fail with a worklets version mismatch.** Both apps use `developmentClient` and
  store builds are compiled from `package.json`, so native and JS match there. Anyone opening the apps in plain Expo Go
  should expect trouble.
- reanimated and worklets must always be moved together (reanimated 4.8 requires worklets 0.14.x).

### typescript 7.0.2 vs ~6.0.3

- 13 workspaces use TypeScript 7 (`tsc` as the native compiler, `allowImportingTsExtensions` in all three app tsconfigs).
  Expo's `expo/tsconfig.base` and its types are tested with 6.0; typecheck is green with 7.0.2 in both apps, so nothing
  is known to break. Expo's warning here is advisory: the TypeScript version has no effect on the Hermes bundle (Babel
  strips types).
- Downgrading only the mobile apps through per-workspace devDependencies would work technically (npm nests the version) but
  `packages/native` and `packages/*` are compiled by both apps from source, so the same sources would be checked by two
  compilers. I did not try this (it needs the same lockfile surgery) and do not recommend it.

## Recommended path before a store release

1. Keep the patch bumps (done). Accept Expo's remaining warnings for `typescript` and `react` for now; they are
   advisory and the checks above are green.
2. On a real phone (iOS and Android), with an EAS development build from the current `package.json`: open the sheets,
   toasts and tab transitions that use reanimated and gesture-handler, and the ticket pass screen. Nothing was run on a
   device in this investigation.
3. If any animation or gesture problem appears, or Expo Go must be supported, do the alignment of reanimated, worklets and
   gesture-handler as its own pull request: regenerate the lockfile once, run the CI checks, test on the phone. The
   combination above is known to pass typecheck, lint, tests, build and the bundle check.
4. Revisit after the next Expo SDK 58 patch: `npx expo install --check` often catches up (react 19.3.1 is likely to
   appear in the next `bundledNativeModules.json`).
5. Add a Dependabot group rule so `react-native-reanimated`, `react-native-worklets` and `react-native-gesture-handler` are
   bumped only together, and only after `npx expo install --check` accepts them.
