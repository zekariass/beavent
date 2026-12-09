# Visual review of the screens merged on 9 Dec 2026

Both apps were run as Expo web builds (public app and business app, Metro dev server) against a throwaway mock API that answered the
shapes of the contract (not committed). Every screen was captured at 390 and 320 px wide, light and dark, English and Amharic (four
looks per width), looked at. Only the Figma frame EV5 (ticket cancelled) was opened for comparison; the other screens were checked against the written standard, not frame by frame. A 200 % font
scale was approximated by doubling every text size and line height in the page (the browser has no system font scale), on the order
screen and the checkout review (and, at 390 px, on the ticket pass). No PNG is committed.

## Fixed in this branch

| Screen | Finding | Fix |
|---|---|---|
| `event-order/[id]` (pay and try again bar) | At 320 px (and at 200 % text) the sticky bar squeezed the price and the hold sentence into a column a few characters wide ("Br 1,68 / 0") because the button took the width. | Price keeps its width, the button sits in a flexible slot where its label may wrap, the hold sentence moved to the bar's note line. |
| `checkout/[organizer]/[event]` (both bars) | Same squeeze of the total ("ብር 1,7 / 60") at 200 % text. | Same pattern: price `flexShrink: 0`, button in a flexible slot. |
| `checkout/[organizer]/[event]` (details step) | A question asked per ticket ("T-shirt size (Required)") repeated once per ticket with nothing saying which ticket it was for. | The label now ends with "Ticket n: type" when more than one ticket is asked (existing string `events.checkout.forTicket`). |
| `checkout/[organizer]/[event]` (review) | English line read "Refunds: Refunds until 7 days before the event." | `events.checkout.terms` is now just the refund sentence in English (Amharic keeps its label, the sentence there does not repeat it). |

## Rendered and fine (no defect found)

Ticket pass valid and cancelled (390/320, four looks, 2x text at 390), order pending, confirmed, failed, expired, checkout details,
review and signed-out review, security phone, email, devices, account signed in and out, sign-in and enter-code, business refund
picker, door events, door home (paired, offline with queued scans, unreadable files warning), door scan (camera asked, camera
running with a fake device, offline with no saved list). Dark contrast, Amharic line height and no clipping held everywhere.

## Fixed in the follow-up branch (fix/screens-polish)

| Screen | Finding | Fix (commit subject) |
|---|---|---|
| Ticket pass, cancelled | "Not valid" heading directly above the banner "Not valid — cancelled". | "Ticket pass: say Not valid once on a cancelled ticket" (heading removed, the banner says it). |
| Sign-in, enter-code | The intro "We'll send a one-time code" stayed after the code was sent. | "Sign-in: the intro sentence goes away once the code is sent" (`SignInPanel` takes an `intro` it hides after sending; the field label already says where the code went). |
| Security devices | "Sign out" looked untappable. | "Devices: Sign out is a secondary button, not a muted trailing word" (small button, 48 dp hit area, label names the device). |
| Quantity steppers (public checkout, business refund and counter) | Amharic minus was a thin hyphen. | "Steppers: draw minus and plus as bars so Amharic matches English" (same weight in both languages; labels were already translated). |
| Door events (business, from More) | Header and section both said "My door events". | "Door events: the stack header is the title, the section does not repeat it" (the Check-in tab keeps its section title). |

## Left as it is (for the owner)

| Screen | Observation |
|---|---|
| Ticket pass, cancelled | Figma EV5 also shows the refund amount and a gradient (the standard forbids the gradient). |
| Sign-in, enter-code | Figma B8 shows six separate digit boxes; the app has one field. |
| Web tab bar (both apps) | Web-only and not changed: the top bar wraps under the title on narrow widths by design (`packages/native/src/tabs.web.tsx`), and the Amharic labels look small next to the English ones. Phones use the native tab bar, which does not wrap. |

## Could not be rendered

- Door scan "camera blocked" state: Chromium reports a denied camera as askable, so the web build always shows "Allow the camera".
  The code path (`door.camera.blocked.*`) was read, not seen.
- Door home and scan with an offline ticket list: needs an Ed25519-signed manifest from the real backend; offline was shown with no
  saved list (the warning state) instead.
- Material Symbols icons did not load while the browser was forced offline (a test artifact: the icon font comes from the network on web).
- System font scale on a device, real device safe areas, real haptics, QR reading and the payment provider page.
