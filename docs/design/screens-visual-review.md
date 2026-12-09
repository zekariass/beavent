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

## Round 2 (10 Dec 2026): the screens merged since round 1

Method as in round 1: both apps as Expo web builds against a throwaway mock API (not committed). Each screen was captured at 390 and
320 px, light and dark, English and Amharic (eight looks), and looked at. Text at about 200 % was approximated by doubling every text
size and line height in the page, on the time step (booking), appointment with a payment due, bookings tab, event review and Today, at
390 px in two looks. The Figma frames b10 (choose a time), b12 (bookings), b14 (payment waiting), bz1 (Today), bz2 (calendar) and bz8
(scan already used) were opened and compared for structure (the owner's rule: similar structure, the look comes from the tokens). No PNG is
committed.

| Screen | Look | Defect | Result |
|---|---|---|---|
| Booking, time step | 390/320, 4 looks | The bar at the foot said "Thursday, December 10, 2026 · 9:00 AM" and wrapped to four or five lines at 320 px, squeezing Continue. | Fixed: the bar reads "December 10 · 9:00 AM" (booking and reschedule); the day strip above already carries the weekday. |
| Booking, time step | 390 | The secondary line of a time ("5:15 in the morning") touched the borders of its cell. | Fixed: the cell keeps a margin, the line wraps. |
| Booking, booked | 390 | Back and Close stayed in the header from the earlier steps (the header options persist); Back did the same as Close. | Fixed: no Back on the booked screen. |
| Bookings tab | 390, 2x | A booking with a payment due said so twice ("Payment needed" in the line and "Due now" at the end). At 2x the end word squeezed the title to a few letters. | Fixed: told once (Due now); ListRow caps a trailing word at a third of the row. |
| Bookings tab (waitlists) | 390 | Days read "Friday, December 11, 2026, Saturday, December 12, 2026 · Morning" (long form with year, joined by commas). | Fixed: `waitlistWhen` leaves the year out and separates days with a semicolon (web uses it too). |
| Appointment, cancel sheet | 390/320 | With nothing paid the sheet said "You won't be charged." and, a line below, "You won't be charged and nothing is kept." (and the fee twice when a fee applies). | Fixed: the sentence says it once; the money lines only break down a payment already made. |
| Appointment, completed | 390 | "Post review" and "Book again" were both primary. | Fixed: Book again is secondary while the review form shows. |
| Event review, "can't review" states | 390 | The empty state and the "Who can review" caption below repeated the same rule. | Fixed: the caption stays only for "after the event" (which does not state the 90 days). |
| Business calendar, Day | 390/320 | A visit under an hour had room for two lines; its third line (service) was cut off, worst in Amharic. | Fixed: blocks under an hour show time and name only. |
| Business checkout | 390 | The "use the customer's credit" row was inset a second gutter from the page edge; the totals ("Due now") were set smaller than the lines above them. | Fixed: row pulled to the edge like other rows; totals use the body size in semibold (`Line` and the checkout's bill rows). |
| Booking: services, review, taken-time sheet, no times; appointment confirmed, pending/failed payment, requested, cancelled; reschedule and its confirm sheet; waitlist join, waiting and offer; intake form; event review pending, written, error, offline, signed out, loading; reviews page; ticket pass review prompt; Today (next-up, empty, error, skeleton); Calendar Day, Week, error with and without saved view; client; attendees and attendee detail ("Entered at 10:57 AM (4:57 in the morning) at Main gate by Abel T."); double entries; door lookup with the "already inside" panel | all looks | Nothing wrong found (contrast, Ge'ez line height, no clipping, targets). | Rendered and fine. |

### Left as it is (for the owner)

| Screen | Observation |
|---|---|
| All stacks (web) | Header Back and Close sit higher than the centred title on the web build; probably a web-only layout of the header slots, not seen on a device. |
| Bookings tab | Offline with no saved tickets shows a red "Your tickets didn't load" and, below, "You're offline. Tickets still open here": two Try again buttons and a contradiction. Copy and flow decision. |
| Appointment, waitlist | Tertiary actions ("Cancel booking", "Leave waitlist") are inset one gutter from the text above (button padding); the same in many screens. |
| Booked screen (Amharic) | "Add to calendar" wraps to two lines and is taller than its neighbour "Directions". |
| Reschedule | The confirm sheet repeats the Now / New time block and the cancellation terms shown on the page behind it (a confirmation; kept). |
| Figma gaps | Progress segments and avatar chips on the time step (the app shows "Step 2 of 3" and name chips); gradient hero card on Bookings and Today (the standard forbids gradients); "Sales today" card on Today (no figures in the contract used by the screen); floating add button on Calendar. |
| `ticket-selector.tsx` | `textAlign: "right"` (React Native has no logical "end"); left alone. |

### Could not be rendered

- Real device: system font scale (2x was approximated in the page), safe areas, haptics, the native tab bars (the web build shows a top bar that wraps).
- The scan screen with a real camera and QR code: the "already inside" panel was reached through Find a ticket (same engine and panel); a scanned code and the offline manifest path were not.
- Appointment cancelled with a refund line: the mock sent no payment, so `refundNotice` printed nothing; the text was read, not seen.
- Payment provider pages, push notifications, a real backend (all answers came from the mock).
