# Beavent design tokens

**Status:** v2, 23 Dec 2026 — identity **Jacaranda** (owner decision, [DESIGN_PHILOSOPHY.md §8](DESIGN_PHILOSOPHY.md#8-open-questions); replaces the emerald + gold v1). Values below are implemented in [`packages/ui/src/index.ts`](../../../packages/ui/src/index.ts); the Figma source is file `ttcEyPmF5esNsfsCeNl0s0` (page Foundations), copied as [`../figma-v2/SPEC.md`](../figma-v2/SPEC.md).
**Source of truth in code:** `@beavent/ui` (`packages/ui`). Web consumes it as the generated `tokens.css` (`--bv-*` variables, Tailwind utilities, `bv-type-*` classes), React Native as plain numbers and strings. **No app defines its own colours, spacing or type sizes.**
**Rule for names:** existing token names (`background`, `surface`, `text`, `textMuted`, `border`, `primary`, `onPrimary`, `success`, `warning`, `danger`; `space[…]`; `radius.sm…full`; the type roles) are stable and keep their meaning. v2 changes values and adds tokens; it renames nothing.

---

## 1. Principles for tokens

1. **Semantic first.** Screens use semantic tokens (`text`, `surface`, `primary`), never palette steps and never hex.
2. **Every foreground has a declared background.** A colour pair is only allowed if it is in the contrast table (§2.4, `contrastPairs` in `packages/ui`, tested in both schemes).
3. **Light and dark are equal citizens.** Every semantic token has both values; nothing is "light only".
4. **Tokens are few.** If a screen seems to need a new token, it probably needs an existing component. New tokens are added here first, then in code.

## 2. Colour

### 2.1 Palette (reference only — do not use directly in screens)

Ivory and ink neutrals are warm; the brand is the violet-to-magenta gradient with a champagne accent; status colours are green, amber, red and blue.

### 2.2 Semantic colour tokens

Figma names in the last column. "Alias" tokens carry the identical value under a second name; both are valid.

| Token | Light | Dark | Use (Figma name) |
|---|---|---|---|
| `background` | `#FBF8F4` | `#14100E` | Screen background (bg/canvas) |
| `surface` | `#F3EDE6` | `#1F1916` | Grouped sections, filled search bar and segmented track, chips' pressed state, skeletons, image placeholders (bg/surface) |
| `surfaceRaised` (alias `raised`) | `#FFFFFF` | `#2A221E` | Fields, sheets, dialogs, menus, the sticky action bar, the tab bar, chips, secondary buttons (bg/raised). Dark mode uses this lighter surface instead of shadows |
| `surfacePressed` (alias `pressed`) | `#E6DED5` | `#3A302B` | Pressed state of rows and chips; disabled button fill (bg/pressed) |
| `inverse` | `#1E1714` | `#F6EFE9` | Toasts and tooltips (bg/inverse); text on it is `textInverse` |
| `midnight` | `#1A1B2E` | `#232540` | Supporting dark: admin sidebar and dark bands (bg/midnight); text on it is `onMidnight` |
| `text` | `#1E1714` | `#F6EFE9` | Primary text, icons (text/primary) |
| `textMuted` | `#6B5F58` | `#B6AAA2` | Secondary text: metadata, Gregorian secondary dates, helper text, placeholders (text/muted) |
| `textSubtle` (alias `fgSubtle`) | `#968A82` | `#857A73` | Disabled text and decorative separators (`·`) only. **Never** for information (text/subtle) |
| `textInverse` | `#FFFFFF` | `#14100E` | Text on `inverse` fills and on photo scrims (text/inverse) |
| `onMidnight` | `#FFFFFF` | `#F6EFE9` | Text and icons on `midnight` |
| `onGradient` | `#FFFFFF` | `#FFFFFF` | Text and icons on the brand gradient, in both schemes |
| `border` | `#E6DED5` | `#3A302B` | Hairline dividers, chip borders, image-less tile outlines |
| `borderStrong` | `#8F847C` | `#7D726B` | Input, checkbox, radio, switch-off and unselected-slot outlines (≥ 3:1 for UI components) |
| `primary` | `#6E2FB3` | `#C3A6FF` | Links, text buttons, selected states, focus, toggles, progress. Solid; never the gradient |
| `primaryPressed` | `#58238F` | `#D9C8FB` | Pressed solid-primary controls |
| `primarySubtle` | `#F1EAFB` | `#2E2342` | Selected chip/date/row fill, selected-state tints |
| `onPrimary` | `#FFFFFF` | `#1E0F33` | Text and icons on solid `primary` (selected time slot, switch thumb) |
| `gradientStart` / `gradientMid` / `gradientEnd` | `#4B2AAD` / `#8A36B8` / `#C2367F` | same | The brand gradient stops (0 / 50 / 100 %). Use the `gradient` object or `bg-brand-gradient`, not the stops directly |
| `accent` | `#C9A15A` | `#D9B46E` | Champagne: rating star, a "Next up" mark. At most once per screen. Never text on light backgrounds (brand/accent) |
| `accentSubtle` | `#F4EAD7` | `#3A2F1C` | Champagne status label background |
| `onAccent` | `#1E1714` | `#1E1714` | Text on `accent` |
| `success` / `successSubtle` | `#1C7650` / `#E3F2EA` | `#62C99A` / `#12301F` | Confirmed, paid, open now; success notice |
| `warning` / `warningSubtle` | `#9A5800` / `#FBEFDC` | `#EFA54E` / `#33240F` | Few left, payment pending, time held; warning notice |
| `danger` / `dangerSubtle` | `#C2321C` / `#FCE8E4` | `#FF7A63` / `#3A1712` | Errors, destructive actions, cancelled, sold out. On subtle fills text is `text`; the status colour is for the icon or dot only |
| `onDanger` | `#FFFFFF` | `#1E1714` | Text on a `danger` fill (destructive buttons) |
| `info` / `infoSubtle` | `#2456B8` / `#E6EEFB` | `#86ABF5` / `#172440` | Neutral system information (offline, postponed); info notice |
| `scrim` | `#14100E7A` | `#00000099` | Behind sheets and dialogs |
| `imageScrim` (alias `imageOverlay`) | `#00000066` | `#00000066` | Circle behind icon buttons placed on photos; bottom fade on hero images |
| `focus` | `#6E2FB3` | `#C3A6FF` | 2 px focus ring (web, keyboard, TV/remote) |

**The brand gradient** is `linear-gradient(90deg, gradientStart 0%, gradientMid 50%, gradientEnd 100%)`, with a 135° diagonal variant for bands. In code: `gradient` from `@beavent/ui` (`colors`, `locations`, `horizontal`, `diagonal`) for `expo-linear-gradient`; on the web the CSS variables `--bv-gradient-brand` and `--bv-gradient-brand-diagonal` and the Tailwind utilities `bg-brand-gradient`, `bg-brand-gradient-diagonal` with `text-on-gradient` for the content.

**Fixed (theme-independent) values:** QR codes are always black modules on `#FFFFFF` with a 16 px quiet zone, in both themes (scanners need it). Photos are never tinted in dark mode. The gradient is identical in both themes.

### 2.3 Theme behaviour

- **Default:** follow the system (`userInterfaceStyle: "automatic"` in the apps' `app.json`, `prefers-color-scheme` on web). An in-app override (System / Light / Dark) lives in Account → Display ([MARKETPLACE_NAVIGATION.md §7](MARKETPLACE_NAVIGATION.md#7-account-and-preferences)).
- **Dark mode is not an inversion.** Elevation is expressed by lighter surfaces (`background` → `surface` → `surfaceRaised`), not shadows (`--bv-shadow-raised` is `none`). Brand and semantic colours shift lighter so they keep contrast; the gradient stays as it is, with white content.
- **React Navigation theme** is built from these tokens in `useBeaventShell()`: `background` → `colors.background`, `text` → `colors.text`, `border` → `colors.border`, `primary` → `colors.primary`.
- **Tab bar:** a `surfaceRaised` bar with a hairline on top; the active tab's icon sits on the gradient pill with a white icon and a `primary` label; inactive icons and labels are `textMuted`.

### 2.4 Contrast pairs (WCAG 2.2)

`contrastPairs` in `packages/ui` lists every allowed foreground/background pair with its minimum ratio (4.5 for text, 3 for large text and UI component boundaries); `packages/ui/test` fails if any pair misses it in either scheme. The pairs include: `text` on `background` / `surface` / `surfaceRaised` / `surfacePressed`; `textMuted` on `background` / `surface` / `surfaceRaised`; `primary` on `background` / `surface` / `surfaceRaised` / `primarySubtle`; `onPrimary` on `primary` and `primaryPressed`; **`onGradient` on each of `gradientStart`, `gradientMid`, `gradientEnd`**; `onAccent` on `accent`; `text` on `accentSubtle` and every `*Subtle` status fill; `onDanger` on `danger`; `textInverse` on `inverse`; `onMidnight` on `midnight`; each status colour on `background`; each status colour on its subtle fill at 3:1 (icons); `borderStrong` and `focus` on `background` and `surfaceRaised` at 3:1.
Not allowed as text: `accent` on `background` (decorative only: the star sits next to the number), `textSubtle` (disabled only).

### 2.5 Colour usage rules

1. **One brand moment per screen region.** The solid `primary` marks selection and text actions; the gradient marks the one main action. If more than ~10 % of a screen's pixels are brand colour, something is wrong.
2. **The gradient is rationed.** Allowed: the one main (primary) button of a screen, the active tab pill, a featured or event band, the logo and the app icon. Content on it is white (`onGradient`). **Never a gradient button on a gradient band** (the secondary button is used there); no gradient text, borders or backgrounds of ordinary content; at most one gradient button per screen.
3. **Champagne appears at most once per screen** (rating stars are part of the rating component and the one allowed use on a results list).
4. **Status colour is never the only signal.** `Sold out` is red *and* says "Sold out"; a selected slot is tinted *and* has a border.
5. **Never put text on a photo without `imageScrim`.** Overlaid text on photos is limited to the photo counter (`1/12`) and nothing else; titles go below images.
6. **Semantic subtle backgrounds are for notices and status labels only**, not for cards, rows or sections.
7. **Links are `primary` and underlined only inside running text.** Standalone links are tertiary buttons.

## 3. Typography

### 3.1 Families

| Role | Latin (`Latn`) | Ge'ez (`Ethi`) |
|---|---|---|
| `display`, `headline` (and the web-only `displayHero`, `displayWeb`) | **Fraunces** SemiBold (the web hero: Regular) | Noto Sans Ethiopic |
| Everything else | **Instrument Sans** 400 / 500 / 600 | Noto Sans Ethiopic 400 / 500 / 600 |

Delivery: mobile bundles `@expo-google-fonts/fraunces` (600 only), `@expo-google-fonts/instrument-sans` and `@expo-google-fonts/noto-sans-ethiopic` (400/500/600), imported by subpath in `packages/native/src/constants/fonts.ts` and loaded by `useBeaventShell()` before the first render. The web loads the same families with `next/font/google` in `apps/web/src/lib/fonts.ts` (CSS variables `--font-latin`, `--font-display`, `--font-ethiopic`).
Choosing the script: `scriptOf(language)` from `@beavent/i18n`. For user-generated text in another script than the UI (an Amharic venue name in the English UI), the `Text` component detects Ge'ez code points (U+1200–U+139F, U+2D80–U+2DDF, U+AB00–U+AB2F) and applies the `Ethi` metrics and font to that string.

### 3.2 Type roles

Latin size / line height in px, tracking in em. Ge'ez never goes below 14 px; its line height is 1.7 × size for body roles and 1.5 × size for headings (marked ᴴ); Ge'ez is never tracked.

| Role | Family, weight | Latn size / line height | Tracking | Use |
|---|---|---|---|---|
| `display` ᴴ | Fraunces 600 | 32 / 38 | −1.5 % | Screen titles on tab roots, the one defining name on a screen (venue or event title, confirmation headline). **The largest type in the apps** |
| `headline` ᴴ | Fraunces 600 | 24 / 30 | −1 % | Sheet and flow-step titles, empty-state headlines, web headings in the console |
| `title1` ᴴ | Instrument Sans 600 | 20 / 26 | −0.5 % | Sheet titles, page sections that need weight ("Choose a time") |
| `title2` ᴴ | Instrument Sans 600 | 17 / 22 | — | Section titles ("Services", "This weekend") |
| `titleSmall` ᴴ | Instrument Sans 600 | 15 / 20 | — | Card titles, list-group headings |
| `body` | Instrument Sans 400 | 16 / 24 | — | Running text, list primary text (Body L) |
| `bodyStrong` | Instrument Sans 600 | 16 / 24 | — | Row titles, service names, prices in lists |
| `bodyMedium` | Instrument Sans 400 | 15 / 22 | — | Dense running text (Body M) |
| `bodySmall` | Instrument Sans 400 | 13 / 18 | — | Row subtitles, footnotes (Body S; Ge'ez 14) |
| `label` | Instrument Sans 500 | 14 / 18 | — | Metadata lines, small buttons, chips, form labels, notice text (Label M) |
| `labelStrong` | Instrument Sans 600 | 14 / 18 | — | Section links, selected chip labels, rating numbers |
| `caption` | Instrument Sans 500 | 12 / 16 | +0.2 % | Legal text, helper and error text, tab labels, Gregorian secondary dates. Ge'ez: 14 / 24 |
| `buttonLarge` | Instrument Sans 600 | 16 / 20 | — | `lg` and `md` button labels (Label L) |

**Web-only roles** (pages ≥ 600 px; the apps never use them): `displayHero` Fraunces 400 64 / 68, −2.5 % (**the landing hero only**); `displayWeb` Fraunces 600 44 / 50, −2 % (marketing headings); `titleWeb` 24 / 30; `titleMediumWeb` 18 / 24; `bodyWeb` 18 / 28; `labelWeb` 15 / 20. `bv-type-*` classes exist for every role (e.g. `bv-type-display`, `bv-type-title-medium-web`).

Tailwind `text-*` sizes are the ladder 12 / 14 / 16 / 18 / 20 / 32 / 44 / 64 (`xs … 4xl`); prefer the role classes.

### 3.3 Typography rules

1. **Weights:** 400, 500, 600 only (the hero's Regular 400 included). No 300 (thin Ge'ez strokes break up on low-density screens), no 700+ except numerals in a large `PriceText`.
2. **No uppercase, no italics as hierarchy; letter-spacing only where the role defines it** (the tight tracking of Fraunces display sizes, the caption's +0.2 %), never as emphasis. Ge'ez has none of them (DD8). Emphasis is weight or colour (`textMuted` vs `text`).
3. **Numerals:** prices, times, counts, countdowns and ticket serials use tabular figures (`fontVariant: ["tabular-nums"]` in RN via `numeric`; `bv-numeric` on web). Ticket serials also use letter spacing 1 and are grouped (`7KQ-29F`) — the one exception, because serials are read aloud at the door.
4. **Line length:** running text ≤ 70 Latin characters per line on wide screens (`maxWidth` 640 dp on tablets/web).
5. **Truncation:** titles in cards wrap to 2 lines then truncate with an ellipsis; names of people 1 line; descriptions use "Read more" expansion, never silent truncation. Never truncate a price, date, time or status.
6. **Font scaling:** support system font scale up to 200 %. Never set `allowFontScaling={false}` except inside the QR panel's serial.
7. **Minimum sizes:** 12 px Latin, 14 px Ge'ez (enforced by the `Text` component and the `bv-type-*` classes).
8. **Display type:** at most 32 px in the apps; at most once per screen; the 64 px hero only on the web landing page.

## 4. Spacing and layout

### 4.1 Scale

`space`: `0 → 0` · `0.5 → 2` · `1 → 4` · `1.5 → 6` · `2 → 8` · `3 → 12` · `4 → 16` · `5 → 20` · `6 → 24` · `8 → 32` · `10 → 40` · `12 → 48` · `16 → 64` · `20 → 80` (the key is the value in 4 px units; CSS variables `--bv-space-0-5`, `--bv-space-1-5`, …).

### 4.2 Layout roles

| Role | Value | Use |
|---|---|---|
| `gutter` | 16 (`space[4]`) | Horizontal page padding on phones |
| `gutterWide` | 24 (`space[6]`) | Horizontal page padding ≥ 600 dp |
| `sectionGap` | 32 (`space[8]`) | Between sections on a scrolling screen |
| `titleGap` | 12 (`space[3]`) | Section title → its content |
| `stackGap` | 8 (`space[2]`) | Between lines inside one item (title → metadata) |
| `inlineGap` | 8 (`space[2]`) | Between inline items (icon → label, chip → chip) |
| `railGap` | 12 (`space[3]`) | Between cards in a horizontal rail |
| `rowPaddingY` | 12 (`space[3]`) | Vertical padding of list rows (min row height 56) |
| `actionBarPadding` | 12 top / 16 sides / `max(12, safe-area bottom)` | Sticky bottom action bar |
| `maxContentWidth` | 800 | Mobile web, tablets |
| `readingWidth` | 640 | Text-heavy detail columns on tablets and web |
| `webContainer` | 1200 | Web marketplace grids |

### 4.3 Breakpoints (web and tablets)

| Name | Width | Layout |
|---|---|---|
| `compact` | < 600 | Phone layouts; one column |
| `medium` | 600 – 1023 | Tablets, small laptops: two-column results (list + map or 2-up cards), detail with side panel for the action box |
| `expanded` | ≥ 1024 | Web marketplace: 3–4-up card grids, sticky booking/ticket box in a right column (360 px) |

### 4.4 Sizes

| Item | Size (dp/px) |
|---|---|
| Minimum touch target | 48 × 48 (use `hitSlop` to reach it for smaller visuals) |
| Button heights | `lg` 52 · `md` 44 · `sm` 36 |
| Input height | 52 (single line) |
| Chip height | 36 |
| Time slot | min 48 high, two lines (Ethiopian with part-of-day word, international small) |
| Switch | 52 × 32, thumb 24 |
| Checkbox, radio | 24 |
| Code cell | 48 × 56 |
| Tab bar | icon pill 56 × 32 plus a one-line label |
| Icon sizes | 16 (with caption), 20 (in rows and buttons), 24 (navigation, standalone); stroke 1.75 |
| Avatar sizes | 24 · 32 · 40 · 56 · 80 |
| List thumbnail | 104 × 104 (venues), 128 × 64 (events, 2:1) |
| Rail card width | `min(320, round((windowWidth − 16) × 0.78))` → 268 on a 360 dp phone (shows a peek of the next card) |

## 5. Shape

### 5.1 Radii

| Token | Value | Use |
|---|---|---|
| `radius.xs` | 4 | Tiny tags, focus-ring inner corners |
| `radius.sm` | 6 | Checkbox |
| `radius.md` | 10 | Inputs, small buttons, notices, time slots, segmented selection, thumbnails ≤ 64 dp |
| `radius.lg` | 14 | Large and medium buttons, search bar, cards, grouped lists, list thumbnails, code cells |
| `radius.xl` | 20 | Top corners of bottom sheets, dialogs, the QR panel |
| `radius.full` | 999 | Chips, status labels, avatars, tab pill, switch, icon buttons |

Full-bleed hero images have no radius. Nested radii: inner radius = outer radius − padding (never an inner radius larger than the outer).

### 5.2 Borders and dividers

| Kind | Spec |
|---|---|
| Divider between rows | Hairline (`StyleSheet.hairlineWidth`), `border`, inset to the text start (not under thumbnails) |
| Section separator | None — use `sectionGap`. A full-width 8 dp `surface` band is allowed only between independent blocks on detail screens |
| Input outline | 1 px `borderStrong`; focused 2 px `primary`; error 2 px `danger` |
| Chip | 1 px `border` on a `surfaceRaised` fill; selected 1.5 px `primary` + `primarySubtle` fill |
| Card outline | None on cards with images. Image-less tiles use 1 px `border` |
| Never | A border **and** a shadow on the same element; dashed borders (except the "add photo" target in the console) |

## 6. Elevation

Three soft levels, two layers each (`shadowLayers`, `elevation` in `@beavent/ui`; Tailwind `shadow-raised|sticky|overlay`). RN style fragments are `boxShadow` arrays: spread `...elevation.sticky` into a `View` style.

| Level | Layers (light) | Dark | Use |
|---|---|---|---|
| `none` | — | — | All resting content |
| 1 `raised` | `0 1 2 #1E17140D` + `0 4 12 #1E17140F` | `surfaceRaised`, no shadow | The selected segment of the scope switch, floating search bar on a map, raised cards when an image-less tile must lift |
| 2 `sticky` | `0 -1 0 #1E17140F` + `0 -8 24 #1E171414` (upward) | `surfaceRaised` (shadow kept) | Sticky action bar *only while content scrolls beneath it* |
| 3 `overlay` | `0 12 32 #1E171424` + `0 2 6 #1E17140F` | shadow kept | Bottom sheets, dialogs, menus, toasts (`elevation.toast` is the same) |

Layers (z-order): content 0 → sticky 10 → tab bar → sheet 100 → dialog 200 → toast 300.

## 7. Motion, iconography and imagery

### 7.1 Motion

| Token | Value | Use |
|---|---|---|
| `duration.fast` | 120 ms | Press feedback, chip selection, checkbox, switch |
| `duration.base` | 200 ms | Sheet resize, banner appear, cross-fades, skeleton → content |
| `duration.slow` | 300 ms | Sheet open/close, full-screen modal |
| `easing.standard` | cubic-bezier(0.2, 0, 0, 1) | Most transitions |
| `easing.exit` | cubic-bezier(0.3, 0, 1, 1) | Elements leaving |

Rules: motion explains a change (a sheet comes from the bottom because it is dismissible downwards); no decorative loops; no parallax on low-end Android; **Reduce Motion** (OS setting) replaces movement with cross-fades of `duration.base`. Skeleton shimmer is a slow opacity pulse, disabled under Reduce Motion. Reanimated (already installed) is the only animation library.

### 7.2 Iconography

- **One set:** **Lucide**, 1.75 px stroke (`iconStroke` in `@beavent/ui`), on every platform: `lucide-react-native` through the `Icon` component of `@beavent/native` (icons imported one by one from `lucide-react-native/icons/<name>`, so only the listed ones reach the bundle) and `lucide-react` through `apps/web/src/components/Icon.tsx`. The two have the same semantic names (`success`, `error`, `pin`, `filters`, …). Do not add an icon font or another SVG pack.
- **Style:** outline everywhere; filled only for the saved heart and the rating star (`heartFilled`, `starFilled`). The active tab shows a white icon on the gradient pill.
- **Colour:** `text` or `textMuted`; `primary` only when the icon is itself the action label or selected; `onGradient` on the gradient.
- **Allowed icons:** the set in the Figma "Icons" frame (arrows and chevrons, bell, bookmark, calendar, camera, chart, check, circle-check/x, clock, compass, copy, card, download, ellipsis, eye, gift, globe, heart, home, image, info, grid, list, lock, sign-out, mail, map, pin, message, minus, moon, navigation, pencil, phone, plus, QR, receipt, refresh, scan, scissors, search, settings, share, shield, filters, device, sparkles, star, store, sun, tag, ticket, timer, trash, triangle-alert, upload, user, users, wallet, wifi-off, close). Anything else needs a reason in the spec and an entry in `icon.tsx`.
- **No icon-per-fact rows** (P7). Metadata is text.

### 7.3 Imagery

| Image | Aspect | List variant | Detail variant | Placeholder |
|---|---|---|---|---|
| Venue cover / gallery | 3:2 | `w320` | `w960` | `surface` fill + the venue's initial in `title1` `textMuted` |
| Event cover | 2:1 | `w320` | `w960` | `surface` fill + category name in `label` `textMuted` |
| Service gallery (work photos) | 1:1 thumbnails, 4:5 viewer | `w320` | `w960` | `surface` |
| Staff avatar | 1:1 circle | `w320` | `w320` | Initials (given name + father's name initial) on `primarySubtle`, `primary` text |
| Organization logo | 1:1, `radius.lg` | `w320` | `w320` | Initial on `surface` |

Rules: images never carry UI text; organizer covers that contain baked-in text are allowed (it is their artwork) but Beavent never overlays text on them. Photos are free-licence and credited (Figma page "Photo credits"); no illustrations of people. See [MOBILE_UI_GUIDELINES.md §6](MOBILE_UI_GUIDELINES.md#6-images) for variant selection and data budgets.

## 8. Formatting tokens (money, dates, times)

Formatting is part of the visual language. All of it comes from `@beavent/money`, `@beavent/calendar` and `@beavent/i18n`; screens never call `toLocaleString`, `Intl` or `Date` formatting directly ([doc 06 §2.1](../../06-markets-and-localization.md#21-calendar-and-time)).

### 8.1 Money

| Context | Format | Example (`en` / `am`) |
|---|---|---|
| Lists, cards, rows, ticket types | Narrow currency symbol, minor digits only when non-zero | `Br 1,800` / `ብር 1,800` ; `Br 49.50` |
| Totals in review/checkout | Same as lists | `Br 2,160` |
| Receipts, payment confirmation, refunds | Always minor digits (existing `format()`) | `ETB 2,160.00` / `ብር 2,160.00` |
| Price types (`catalog` `PriceType`) | `FIXED` → amount · `FROM` → "from {amount}" · `FREE` → "Free" · `ON_CONSULTATION` → "Price on consultation" | `from Br 1,200` |
| Ranges (variants, staff prices) | "{min} – {max}" sharing one symbol | `Br 1,200 – 2,400` |
| Strikethrough (promotions) | Old price `textMuted` with strikethrough after the new price | `Br 1,350  ~~Br 1,500~~` |
| Free events / tickets | "Free" (never "Br 0") | `Free` / `ነፃ` |

**Gap:** `@beavent/money` `format()` always prints minor digits with the ISO code (`ETB 1,500.00`). Add a display helper (e.g. `formatDisplay(value, locale)`) using `currencyDisplay: "narrowSymbol"` and dropping `.00` — in the package, not in screens.

### 8.2 Dates

| Context | Ethiopian-first (`am`, `om`) | Gregorian-first (`en`) |
|---|---|---|
| Long (detail screens) | `ቅዳሜ፣ ታኅሣሥ 6 ቀን 2019 ዓ.ም.` + caption `(15 Dec 2026)` | `Tuesday, 15 December 2026` + caption `Tahsas 6, 2019 E.C.` |
| Short (cards, rows, slot headers) | `ቅዳሜ፣ ታኅሣሥ 6` | `Sat, 15 Dec` |
| Relative (≤ 6 days ahead) | `ዛሬ` (Today), `ነገ` (Tomorrow), then weekday | `Today`, `Tomorrow`, then weekday |
| Date-strip pill | Weekday abbreviation + day number in the preferred calendar; month label above the strip in both calendars when they differ | `Sat` / `15` |

The year is omitted when it is the current year in the preferred calendar. Calendar preference: `iam.users.display_calendar`, defaulting from the market (`ETHIOPIAN` in ET) for `am`/`om` and to `GREGORIAN` for `en` (DD7).

### 8.3 Times

| Context | User prefers Ethiopian time | User prefers standard time |
|---|---|---|
| Appointment and ticket detail, confirmation, reminders | `ማታ 2:00` + muted `(20:00)` | `8:00 PM` + muted `(2:00 in the evening, Ethiopian time)` |
| Slot chips, cards, rows | Two lines: `ጠዋት 3:00` / caption `9:00` | One line: `9:00 AM` |
| Durations | `1 ሰዓት 30 ደቂቃ` (ICU plural keys) | `1 h 30 min`; `45 min`; `3 h` |
| Countdowns (holds, reservations) | `09:42` tabular | `09:42` tabular |

**Implemented:** `formatDualTime()` returns `{ primary, secondary }`; international time for people is 12-hour with AM/PM in every language (`formatClock`, decision Q7), so the Amharic secondary reads `(9:00 AM)` as in doc 06. Partner and staff tools use the 24-hour `formatStandardTime`.

### 8.4 Other values

| Value | Format |
|---|---|
| Rating | One decimal, star icon in `accent`, count in `textMuted`: `★ 4.8 (212)`. Shown only when `rating_count ≥ 3`; otherwise the text "New on Beavent" |
| Distance | `800 m`, `1.2 km`, `12 km` (no decimals ≥ 10 km) |
| Counts | ICU plurals from `@beavent/i18n` (`{count, plural, one {# ticket} other {# tickets}}`) |
| Phone numbers | Displayed in national format with spaces (`091 123 4567`), stored E.164 |
| Ticket serials | Groups of 3 with a hyphen, tabular, `letterSpacing` 1 |

## 9. Implementation notes

- `packages/ui/src/index.ts` holds every token in this document plus `textRoles`/`textStyle`/`roleMetrics`, `gradient`, `shadowLayers`/`elevation`, `fontSizePx`, `scriptOfText`, `contrastPairs`/`contrastRatio`, `layout`, `size`, `duration`/`easing`; `npm test -w @beavent/ui` checks every allowed pair in both themes, the type rules (weights, Ge'ez minimums, 32 px cap for app roles) and that `tokens.css` is current (`npm run generate -w @beavent/ui`).
- Web apps `@import "@beavent/ui/tokens.css"`: CSS variables for both schemes (`prefers-color-scheme`, overridable with `<html data-theme>`), Tailwind colour names (`bg-surface`, `bg-raised`, `text-fg`, `text-fg-muted`, `border-border-strong`, `bg-primary`, `text-on-primary`, `bg-brand-gradient`, `text-on-gradient`, `bg-midnight`, `text-on-midnight`, `shadow-raised` …), Beavent radii and sizes for `rounded-*`/`text-*`, `bv-type-*` role classes with Ge'ez metrics, `bv-numeric`, a global focus ring and `accent-color`.
- Mobile reads tokens through `useApp().colors` and the components in `@beavent/native` (`packages/native/src/ui`).
- History: v1 (19 Nov 2026) was emerald + Adey gold with the system font; the migration plan of that version is complete and removed. Decision record: DESIGN_PHILOSOPHY.md §7–8.
