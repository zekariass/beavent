# Beavent redesign v2 — implementation spec (from Figma, 23 Dec 2026)

Figma file: "Beavent — Product design", key `ttcEyPmF5esNsfsCeNl0s0`
(https://www.figma.com/design/ttcEyPmF5esNsfsCeNl0s0). Look at a frame with the Figma MCP tool
`get_screenshot` (fileKey + nodeId from the index below), or download the PNG URL it returns with curl. READ ONLY:
never call `use_figma` or change the Figma file. The old file ZwbRlsjOrrYoQtV6MGPl0P and the PNGs in
docs/design/figma-export/ are superseded.

Status: Step 1 (identity, foundations, components) approved by the owner. Steps 2–10 are delivered "for review";
the owner asked for implementation to start in parallel. Frames whose name says "proposed" had no backend then
and were left out of that wave; they are built since (December 2026).

## Identity "Jacaranda" (replaces DD1 emerald + Adey gold)
- Brand gradient (linear, left→right; also a diagonal variant): #4B2AAD 0% → #8A36B8 50% → #C2367F 100%.
  Brand moments only: the one main button per screen, active tab indicator, featured/event bands, logo, app icon.
  All text/icons on the gradient are white (`onGradient`). Never a gradient button on a gradient band (use Secondary).
- Solid primary for links, selection, focus, toggles: #6E2FB3 light / #C3A6FF dark.
- Champagne accent #C9A15A (dark #D9B46E), at most once per screen. Ivory canvas, midnight supporting dark.

## Colour tokens (Figma name | light | dark)
bg/canvas #fbf8f4 #14100e · bg/surface #f3ede6 #1f1916 · bg/raised #ffffff #2a221e · bg/pressed #e6ded5 #3a302b
bg/inverse #1e1714 #f6efe9 · bg/midnight #1a1b2e #232540
text/primary #1e1714 #f6efe9 · text/muted #6b5f58 #b6aaa2 · text/subtle #968a82 #857a73 · text/inverse #ffffff #14100e
text/on-primary #ffffff #1e0f33 · text/on-accent #1e1714 #1e1714 · text/on-midnight #ffffff #f6efe9 · text/on-gradient #ffffff #ffffff
border/default #e6ded5 #3a302b · border/strong #8f847c #7d726b
brand/primary #6e2fb3 #c3a6ff · brand/primary-pressed #58238f #d9c8fb · brand/primary-subtle #f1eafb #2e2342
brand/accent #c9a15a #d9b46e · brand/accent-subtle #f4ead7 #3a2f1c
brand/gradient-start #4b2aad · gradient-mid #8a36b8 · gradient-end #c2367f (same in dark)
status/success #1c7650 #62c99a (subtle #e3f2ea #12301f) · warning #9a5800 #efa54e (subtle #fbefdc #33240f)
danger #c2321c #ff7a63 (subtle #fce8e4 #3a1712) · info #2456b8 #86abf5 (subtle #e6eefb #172440)
overlay/scrim #14100e7a / #00000099 · overlay/image #00000066
Map onto the existing semantic names in packages/ui (background=canvas, surface, fg=text/primary, fgMuted, primary,
onPrimary, primarySubtle, accent, onAccent, border, borderStrong, danger …) and ADD the new ones (raised, pressed,
inverse, midnight, onMidnight, subtle, gradientStart/Mid/End, onGradient, info/infoSubtle, scrim, imageOverlay).
Keep existing names working so screens keep compiling.

## Spacing / radius
space 0 2 4 6 8 12 16 20 24 32 40 48 64 80 · radius xs4 sm6 md10 lg14 xl20 full999.
Layout rules unchanged: 16 px phone gutters, 32 px between sections, 12 px title-to-content, 48 dp targets.

## Type (family weight size/line-height, letter-spacing)
Mobile: Display Fraunces SemiBold 32/38 -1.5% · Headline Fraunces SemiBold 24/30 -1% · Title L Instrument Sans
SemiBold 20/26 -0.5% · Title M 17/22 · Title S 15/20 · Body L Regular 16/24 · Body M 15/22 · Body S 13/18 ·
Label L SemiBold 16/20 · Label M Medium 14/18 · Caption Medium 12/16 +0.2%.
Web: Display XL Fraunces Regular 64/68 -2.5% (landing hero only) · Display L Fraunces SemiBold 44/50 -2% ·
Display M Fraunces SemiBold 32/38 · Title L Instrument Sans SemiBold 24/30 · Title M 18/24 · Body L 18/28 ·
Body M 15/22 · Body S 13/18 · Label SemiBold 15/20 · Caption Medium 12/16.
Ge'ez: keep Noto Sans Ethiopic in code (Figma used Menbere only because Noto is missing there); line height 1.7 body,
1.5 headings, never below 14 px. Weights 400/500/600 only. No uppercase.
Fraunces and Instrument Sans are open-licence Google fonts: mobile via @expo-google-fonts/fraunces and
@expo-google-fonts/instrument-sans; web via next/font/google. Icons: Lucide (lucide-react-native, lucide-react),
1.75 px stroke. These dependencies are part of the approved Step 1 identity; check the bundle budget.

## Elevation (shadows; never border + shadow together)
1 Raised: 0 1 2 #1e17140d + 0 4 12 #1e17140f · 2 Sticky (upward): 0 -1 0 #1e17140f + 0 -8 24 #1e171414 ·
3 Overlay: 0 12 32 #1e171424 + 0 2 6 #1e17140f.

## Component notes (Figma page "Components", 2:4)
Buttons 6:123 (Primary = gradient, Secondary = outline, Tertiary/text, Danger; Large/Medium/Small) · Chips, status
label (4 tones: neutral/success/warning/danger), rating 6:194 · Inputs, navigation, pickers 7:383 (text field with
label above and helper below, search bar, scope switch, date strip, time slot: Ethiopian time with part-of-day word on
the big line e.g. "ጠዋት 3:00", international time small; list row; nav bar; consumer tab bar Explore · Saved ·
Bookings · Account with gradient active pill; sticky price+action bar) · Cards 8:208 (venue card Rail/List, event card
Rail/List/Compact) · Selection and code entry 38:144 (code cells, switch, checkbox, radio, option row) · Sheets, map
and booking 39:150 (sheet header, map pin, notice 4 tones, service row, keypad) · Tab bar / Business 63:614
(Today · Calendar · Check-in · Sales · More; door-only roles see Check-in · More).

## Design-led changes vs the current code (build them)
- Filters as chip groups on one sheet (not long radio lists).
- Choose tickets as a bottom sheet (M-EV-07).
- Console sidebar grouped by capability: Bookings (Calendar, Clients, Forms, Menu, Team, Rota, Booking rules) ·
  Sales (Sell, Products, Refund requests, Cash drawer, Gift cards) · Money (Earnings, Money report, Verification,
  Get paid) · Getting found (On Beavent, Reviews, Marketing, Booking link, Website booking) · Events. Organizer-only
  businesses: Events (Events, Door devices and staff) · Money · Getting found (On Beavent, Reviews, Marketing,
  Ticket widget) · Business (Team and roles). Hide groups a business does not have.
- Web public site gets a footer.
- Admin console: midnight sidebar "Beavent admin", 18 items, footer with role · market, language switch, sign out.

## Frame index (nodeId  name) — see FRAMES.md
