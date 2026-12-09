# Dry-run checklist: real phones and a real scanner

For the owner. Nothing in the repository can replace this test: the automatic tests never ran on a real phone, with a
real camera, a real screen brightness or a real network that drops. Do it once before the pilot, and again after any
big change to the apps. About half a day for one person with two phones.

**How to use it.** Go in order. Each step says what to do, what you should see, and what to write down if it is
different. Tick Pass or Fail. If a step fails, do not stop: write it down, take a screenshot, go on. At the end, fill in
the results sheet and send it with the screenshots to the developer.

**Words in quotes** ("Get tickets") are the English texts on the screen. In Amharic they differ; step 5 covers that.

**Marks.** `needs <thing>` means the step cannot be done yet because something is not available (for example a real SMS
provider). Mark it Skipped, do not guess. `ask the developer` means the repository does not say how, so a person who
knows the setup must help.

## 0. Setup

You need: two phones (one is the scanner; ideally Android, see 0.1), a computer on the same Wi-Fi, a laptop browser for
the console, and a QR code of a ticket from a different event (for step 2.5).

**0.1 Which build to install.** Both apps contain native parts that did not exist in earlier test builds: the Business
app now needs `expo-crypto` (the door files on the phone are encrypted) and the camera; the consumer app needs
`expo-brightness`. An old build will not work. Ask the developer for a **new development build** of both apps for your
phones. How builds are made is in [release.md](../release.md) section 3 (`npx eas-cli@latest build --profile
development ...`). Two limits: the `development` profile in `eas.json` builds an iOS **simulator** app, not one for a
real iPhone, and a real iPhone needs an Apple developer account (owner decision D11), so start with Android phones.
Expo Go does not work ([toolchain.md](../toolchain.md)). [ ] Pass  [ ] Fail  [ ] Skipped (no build for your phone)

**0.2 What must be running** (the developer starts it; ask for this list to be confirmed):

- `docker compose up -d` (database, Redis, RabbitMQ, file storage, Mailpit, and the two payment stubs).
- The API on port 8080 (README: `./gradlew bootRun`, local profile; from `services/backend`).
- The web platform on port 3000 (`npm run dev -w @beavent/web`).
- Metro for each app (`npx expo start` in `apps/public-mobile` and in `apps/business-mobile`).

**0.3 Point the apps at the test backend.** A phone cannot reach `localhost` on your computer. Every address must use
your computer's Wi-Fi address (written `<LAN>` below, for example `192.168.1.20`). The repository names the settings
but nobody has written a real-phone recipe, so **ask the developer** to set and confirm all of these:

| Setting | Must point at | Where it is read |
| --- | --- | --- |
| `EXPO_PUBLIC_API_URL` (both apps, set when Metro starts or the build is made) | `http://<LAN>:8080` | release.md section 1; `packages/native/src/app-context.tsx` |
| `EXPO_PUBLIC_WEB_URL` (links the apps open) | `http://<LAN>:3000` | `packages/native/src/links.ts` |
| `NEXT_PUBLIC_API_URL` and `BEAVENT_API_URL` (web) | `http://<LAN>:8080` | `apps/web/src/lib/*.ts` |
| Payment stub `PUBLIC_URL` (`arifpay-stub`, and `chapa-stub` if used) and the API's `PUBLIC_API_URL` | `http://<LAN>:8091` and `http://<LAN>:8080` | `docker-compose.yml`, `.env.example` |
| The API must accept the web address you use in the browser | ask the developer | CORS |

If the payment page opens as "cannot connect" on the phone in step 1.7, the stub address is the cause.

**0.4 Test accounts and phone numbers.**

- Use made-up numbers in the Ethiopian form, for example `0911 00 0001` (consumer buyer), `0911 00 0002` (second buyer,
  receives a gift), `0911 00 0003` (business owner and console user), `0911 00 0004` (door helper). Have one email
  address you can read. Ask the developer if a number is refused.
- The payment stubs decide the result by the **last four digits of the buyer's phone**: `0001` pays, `0002` fails,
  `0003` never completes, `0004` pays with a doubled notice, `0005` pays with no notice
  ([tools/arifpay-stub/README.md](../../tools/arifpay-stub/README.md)). Pick buyer numbers with that in mind.
- Admin: sign in once at the admin address, then ask the developer to run, from the main folder,
  `db/scripts/grant-staff-role.sh <your number> SUPER_ADMIN` (README, "Admin console access").
- Business and organizer: sign in at `http://<LAN>:3000/en/business` and finish "Create a business"
  (`/en/business/onboarding`). Online payments and ticket sales open only after verification: send step 3.7 early and
  approve it in step 4.3. Ask the developer for a ready test business (services, a class, staff) if you do not want to
  type them all in.

**0.5 How you see sign-in codes.** No real SMS is sent in the test setup (`beavent.sms.provider=log`): the code is
printed in the API's log window on the computer. Email codes arrive in Mailpit at `http://localhost:8025`. Real SMS:
`needs the SMS provider (D4)`; then repeat step 1.1 once with a real SIM.

**0.6 Screenshots.** Take one for every failure and for steps that say "screenshot". Name each with its step number.

## 1. Consumer app ("Beavent", first phone)

**1.1 Sign in with a code.** Open the app, Account tab, "Sign in". Type `0911 00 0001`, continue, read the code in the
API log, type it. Expect: you are signed in and the Account tab shows your number. Screenshot of the code screen. Write
down: any error text, how long the code took. [ ] Pass  [ ] Fail

**1.2 Wrong code and resend.** Sign out (Account, "Sign out"), sign in again, type a wrong code. Expect: "That code is
wrong or has expired. Check it, or ask for a new one." After several wrong tries: "Too many wrong codes. Ask for a new
code to try again." Wait for "Send a new code in ...", tap "Send a new code": "A new code was sent." and the new code
works. Write down texts that differ or a countdown that never ends. [ ] Pass  [ ] Fail

**1.3 Explore, scope switch.** Explore tab. Expect: a switch "Beauty" / "Events". Tap "Events": events. Tap "Beauty":
services. Use the search. Write down: empty lists, missing pictures, unreadable text. [ ] Pass  [ ] Fail

**1.4 Open an event.** Tap an event you published (do 3.1 to 3.3 first). Expect: title, date in two calendars, place,
all-in price ("all-in"), a "Get tickets" bar at the bottom, Share. [ ] Pass  [ ] Fail

**1.5 Event states.** Look at an event not yet on sale, a sold-out one and a cancelled one (make them in the console).
Expect "Tickets go on sale on ...", "Sold out" with "Check back: ...", "This event was cancelled by the organizer".
[ ] Pass  [ ] Fail  [ ] Skipped (no such event)

**1.6 Buy 2 tickets.** Paid ticket type, "Get tickets", choose 2, continue. Expect "Review and pay" with the total (and
"Sign in to buy" if signed out), then the payment page opens. [ ] Pass  [ ] Fail

**1.7 Pay with the sandbox.** The payment page has **Pay / Decline / Cancel** buttons (the stub). Tap Pay. Expect: back
in the app, "Your order" with "Your tickets" (2). Repeat with a buyer whose number ends `0002` and tap Pay: the stub
fails it; expect a clear failure, no tickets, and a way to try again. Real provider: `needs the Chapa or ArifPay
sandbox (D1, D2)`. [ ] Pass  [ ] Fail

**1.8 Order held, then released.** Start an order, do not pay, wait. Expect "Your tickets are held for ..." counting
down, then the tickets go back on sale. [ ] Pass  [ ] Fail

**1.9 Sold out while buying.** Make an event with a type that has 2 tickets (3.2). On phone A choose 2 and stop at
"Review and pay". On a browser or phone B buy both. On phone A pay. Expect "Those tickets were just taken" with a way to
choose again, and no charge. [ ] Pass  [ ] Fail

**1.10 Ticket pass and brightness.** Open a ticket (from the order or the Bookings tab). Expect a large QR code, serial,
event, date and time; the screen gets brighter while the pass is open and goes back when you leave. Look at it in a
dim room. Write down: QR too small, brightness stuck. Screenshot. [ ] Pass  [ ] Fail

**1.11 Give a ticket away.** On a ticket tap "Give to someone else", enter `0911 00 0002`, "Send the ticket". Expect
"Waiting for ... to accept". On the second phone sign in as that number, open the offer (Inbox, or the offer link) and
accept. Expect the ticket is now only in the second account and the first shows "Given away". Also try "Cancel the
transfer" on another ticket before it is accepted. [ ] Pass  [ ] Fail

**1.12 Saved tab.** Tap the heart on a place and on an event. Saved tab: both are listed; empty state "Nothing saved
yet". Remove one. [ ] Pass  [ ] Fail

**1.13 Book an appointment and pay a deposit.** Explore, Beauty, a business with a deposit (set in the console under
booking rules, "Deposit"). Choose service, "Choose a time", "Review and book". Expect the cancellation terms and "Free
cancellation until ..." on the review, then the payment page; tap Pay. Expect "You're booked", and the booking in the
Bookings tab with "Deposit paid". [ ] Pass  [ ] Fail

**1.14 Time just taken.** Phone A: start a booking up to "Review and book". Phone B or the console: book the same time.
Confirm on A. Expect "That time was just taken" and "Pick a new time". [ ] Pass  [ ] Fail

**1.15 Reschedule.** Open the booking, change the time. Expect "Currently: ...", free times, "Move to ...?", "Confirm
new time", "Your price stays as booked." Very close to the visit: "Changes this close to the visit need a call."
[ ] Pass  [ ] Fail

**1.16 Cancel and the refund wording.** Cancel one booking inside the free period and one after it. Expect, as it
applies: "Your deposit of ... will be refunded.", "Cancelling now keeps ... of your deposit and refunds ...",
"Cancelling now keeps your deposit of ...". Afterwards "We're arranging your refund.", then "Your refund of ... is on its
way." Write down wording that is wrong, or a refund that never shows. [ ] Pass  [ ] Fail

**1.17 Waitlist offer.** Join the waitlist of a fully booked time ("Join waitlist"). Cancel the blocking booking in the
console. Expect a screen "A time opened up" with "Held for you: ... left", "Book this time", "Not this time". A push
notice on the phone `needs push credentials (Apple key, Firebase)`; without them look in the Inbox. [ ] Pass  [ ] Fail
[ ] Skipped

**1.18 Review an event after being scanned in.** Do step 2.3 first so the ticket is admitted. Open the event: expect
"Review this event" ("You were there. Tell others how it was."). Give stars and a comment, send. Before the scan the app
must say "This event can't be reviewed" or "You can review after the event". [ ] Pass  [ ] Fail

**1.19 Report a review.** On the event page find a review by another account, tap "Report". Expect the reasons (spam,
offensive, other), a note box, "Send report", then "Thank you. We will look at this review." On your own review: "You
cannot report your own review." Check it in the admin console (4.6). [ ] Pass  [ ] Fail

**1.20 Change the phone number.** Account, "Sign-in and security", "Phone number", enter `0911 00 0006`. Expect a code to
your current number first ("To make sure it is you ..."), then a code to the new number, then "Your number is changed"
and a line that other devices were signed out. Try to change it again at once: "Some actions are paused for 24 hours".
The second phone, signed in with the old number, must be signed out. [ ] Pass  [ ] Fail

**1.21 Change or add the email.** Same place, "Add an email" (or "Change email"). Type `a+b@example.com`: "Leave out
the + sign and what follows it." Use a normal address and read the code in Mailpit. Expect "Your email is saved".
[ ] Pass  [ ] Fail

**1.22 Devices.** Account, "Where you are signed in": "This device" and "Other devices". "Sign out" one, and try "Sign
out of all other devices". The other phone is signed out. [ ] Pass  [ ] Fail

## 2. Business app ("Beavent Business", scanner phone)

Sign in with `0911 00 0003` (owner). Tabs: Today, Calendar, Check-in, Sales, More.

**2.1 Pair the scanner phone.** More, "My door events" (or the Check-in tab), open the event, tap "Scan with this
phone" (a signed-in owner pairs without a code). Expect the Check-in tab to show "Paired as ...", "Scan tickets", "Find
a ticket" and "Ready offline · N tickets · updated ...". To pair a **door helper** with a typed code ("Enter a pairing
code", eight characters like `7KQ2-9FXD`, one use, 15 minutes), a manager must make the code with
`POST /v1/orgs/{orgId}/events/{eventId}/devices`; there is no console screen for it, so `ask the developer` for a code.
Screenshot of the paired home. [ ] Pass  [ ] Fail

**2.2 Camera permission.** First "Scan tickets": "Allow the camera to scan tickets", tap "Allow the camera". Also refuse
once on a second install: expect "The camera is off for Beavent" and "Open settings", and "Find a ticket by hand" still
works. [ ] Pass  [ ] Fail

**2.3 Scan a valid ticket.** Open a pass on the consumer phone (1.10), "Scan tickets" on the scanner, hold it up.
Expect within about a second "Admitted", a vibration, and the panel clears by itself. Try a dim place and a small or
cracked screen. Write down how long it takes. [ ] Pass  [ ] Fail

**2.4 Scan the same ticket again.** Expect "Already inside" with "Entered at <time> at <gate> by <name>" (the first scan,
the gate if you named one at pairing, the staff member). Write down if the name or gate is missing. [ ] Pass  [ ] Fail

**2.5 Wrong event, date, taken back.** Scan a ticket of another event, or any other QR code. Expect "Ticket not found"
with "This code is not a ticket for this event." (or "That is not a Beavent ticket code."). Another date: "Wrong date".
A refunded ticket: "Ticket no longer valid", "This ticket was refunded." [ ] Pass  [ ] Fail

**2.6 Find a ticket by hand.** "Find a ticket": type a name, the end of a phone or a serial. Expect matches, and "Check
in" admits. [ ] Pass  [ ] Fail

**2.7 Offline scanning.** With "Ready offline" showing, switch the scanner to airplane mode. Scan a new ticket: expect
"Admitted (offline)" with "Checked against the saved list". Scan a used one: "Already inside". [ ] Pass  [ ] Fail

**2.8 Come back and sync.** Airplane mode off. Expect "Online · everything is sent" within about a minute (or tap "Sync
now"), and the console attendee list (3.3) shows the offline ticket as inside. For a double entry: pair a second phone,
scan one ticket on both while both are offline, reconnect both; expect "Another phone let this ticket in as well", a
"Needs a supervisor" count, and the "Double entries" screen. [ ] Pass  [ ] Fail

**2.9 Unreadable-files warning.** "... scan records on this phone could not be opened and were set aside" appears only
if a door file is damaged, and you cannot cause that from the app. `Ask the developer` to damage one file on a test
phone; otherwise Skipped. [ ] Pass  [ ] Fail  [ ] Skipped

**2.10 Revoked phone.** Ask the developer to revoke the device (no console screen is documented). Expect "This phone
was removed from the door. Pair it again to keep scanning." and that unsent scans are kept. [ ] Pass  [ ] Fail
[ ] Skipped

**2.11 Sell at the door with cash.** Check-in home, "Sell tickets". If it says "The cash drawer is closed": enter
"Starting cash (birr)", "Open the drawer". Add tickets ("Add one ..."), enter "Cash received (birr)" above the total.
Expect "Give back <change>", then "Sold" with "paid in cash", an order and receipt number, and ticket codes (the text to
the buyer shows only in the API log). [ ] Pass  [ ] Fail

**2.12 Sold out at the door.** Sell the last tickets: "Sold out" and "N left" counts that fit. [ ] Pass  [ ] Fail

**2.13 Partial refund.** Event screen, "Sales of the day", open the sale, refund. Expect "Tickets to give back" with
one-fewer / one-more buttons, "Give back <amount>", then "<amount> given back from the drawer". That ticket then scans
as "Ticket no longer valid". More cash than the drawer holds: "There is not that much cash in the drawer."
[ ] Pass  [ ] Fail

**2.14 Drawer open and close.** Event screen or Sales tab, "Cash drawer": "Should be in the drawer: ...". Put in or take
out cash, "Count and close", "Cash counted (birr)", "Close the drawer". Expect the difference shown and the drawer
closed. [ ] Pass  [ ] Fail

**2.15 Walk-in.** Today tab, "Walk-in" (also on Calendar). Choose person and service, type name and phone, save.
Expect "New walk-in" with "Starts <time>", then the visit on Today and Calendar. [ ] Pass  [ ] Fail

**2.16 Today and Calendar with a class.** Make a class in the console (3.1, kind "Class (repeats, with an instructor
and a room)"). Look at Today and Calendar. Expect the class on its days (tapping opens the event) and visits under the
right staff and time. [ ] Pass  [ ] Fail

**2.17 Checkout with a tip.** Today, open a visit, "Check out". Expect the bill, "Tip" with "No tip", amounts and "Other
amount"; a cash payment needs the drawer open ("Open the drawer"). Finish; a receipt shows. [ ] Pass  [ ] Fail

## 3. Console on the web (browser, `http://<LAN>:3000/en/business`)

**3.1 Create an event with cover and alt text.** Events, "Create event" (`/en/business/o/<orgId>/events/new`): title,
category, "How does it run?", language, "Create and continue". Steps: Details, Date and time, Place, Page content,
Tickets, Settings, Review and publish. In **Page content**, "Cover picture": "Choose a picture" (JPEG or PNG, under
10 MB), "Upload picture", then "Picture description in Amharic" and "... in English", "Save description". Expect "Cover
picture saved." and "Picture description saved." Try a 12 MB file and a GIF: both refused with text. [ ] Pass  [ ] Fail

**3.2 Ticket types.** Tickets, "Add a ticket type": a free one, a paid one at Br 200, one with only 2 available. In
Settings turn on "Let buyers pass tickets to someone else". [ ] Pass  [ ] Fail

**3.3 Publish.** "Review and publish": "Still needed before it can be sent" empties, then "Publish". A first event is
checked by Beavent staff ("Waiting for review"; `ask the developer` where staff approve it). Expect "Published" and the
event in the consumer app (1.3). The attendee list and sales numbers are on the same event page. [ ] Pass  [ ] Fail

**3.4 Marketing segment, live preview.** Marketing, Segments, "New segment". Add a rule, for example "At least this many
visits". Expect "Who it selects" with a count that changes as you type, and "Counted from the fields as they are now.
Nothing is saved until you save." No rule: "Add a rule to see who it selects." Save: "Saved. The count is updated."
[ ] Pass  [ ] Fail

**3.5 Campaign with conversions.** Marketing, "New campaign": choose the segment, write a message, send to your own
test clients (real SMS `needs the SMS provider (D4)`; email shows in Mailpit). Open the link, book or buy. The
campaign page shows "Bookings and tickets after the message" with 1 and the revenue. Refund that order: the revenue
goes down, with "Before refunds ..." beside it. [ ] Pass  [ ] Fail

**3.6 Refund with a series pass.** Sell a class series pass, attend one date (scan), refund the order
(`/en/business/o/<orgId>/refund/<orderId>`). Expect "This is a series pass. Only the N dates still to come (of M) are
given back; dates that have started or were attended are not." and an amount that matches. [ ] Pass  [ ] Fail

**3.7 Verification submission.** Verification (`/en/business/o/<orgId>/verification`): "Business details", then send the
documents. Expect "Being checked" and the steps "Sent", "In review". It turns "Verified" after 4.3. [ ] Pass  [ ] Fail

**3.8 Website booking widget, allowed and blocked site.** `Ask the developer` first to allow local test pages:
`beavent.embed.allow-localhost` is off by default (environment form `BEAVENT_EMBED_ALLOW_LOCALHOST=true`), and the real
list accepts only `https://` addresses. Then:

1. Console, "Booking on your website" (`/en/business/o/<orgId>/embed`). Under "Websites that may show the form" write
   `http://localhost:4001`, "Save". Changing the list asks for a code: "Confirm and save".
2. Copy the "Code for your website".
3. Make a folder with `index.html` holding a heading and the pasted code. Serve it twice, in two windows, from that
   folder: `python3 -m http.server 4001` and `python3 -m http.server 4002`.
4. Open `http://localhost:4001/`: the booking form shows and works up to the review step.
5. Open `http://localhost:4002/`: the form must be blocked (empty frame or a refusal).

Write down what the blocked page shows. [ ] Pass  [ ] Fail  [ ] Skipped (no developer help)

**3.9 Website ticket widget.** Same page, "Selling tickets on your website": choose the event, copy the code, paste into
a second test page, repeat the allowed and blocked check. On the allowed page buy a ticket with the stub. Expect the
tickets, the payment page, then "Show my tickets", and the order in the console. [ ] Pass  [ ] Fail

## 4. Admin console (`http://<LAN>:3000/ops`; the path is `ADMIN_PATH`, default `ops` locally)

**4.1 Staff sign in.** Sign in with the number made SUPER_ADMIN (0.4). Expect the menu: Verification queue,
Organizations, Reviews, Refunds, People, Markets, Support settings and more. A person without a staff role is refused.
[ ] Pass  [ ] Fail

**4.2 Market readiness.** Markets, open Ethiopia. Expect "Market readiness" with "N of M checks passed", "Not ready",
and each check with its owner and "Read from". Checks only a person can judge offer "Confirm this check": confirm one
with a note (a code is asked), then "Withdraw confirmation". Moving the market to live must be refused while not ready.
Many checks are red today (legal texts, tax rates, SMS sender): that is expected, see
[activation-gates.md](activation-gates.md). [ ] Pass  [ ] Fail

**4.3 Verification queue.** Open your test business case and approve it. After a reload the console (3.7) says
"Verified". Also try "needs changes" once and read what the business sees. [ ] Pass  [ ] Fail

**4.4 Support settings.** "Support settings": contact, time zone, hours, first-response targets, weekly review day,
pilot pace. Read-only here (they are configuration: [configuration.md](../ops/configuration.md)). Check the hours are
the ones you want. [ ] Pass  [ ] Fail

**4.5 People actions with step-up.** People: search by phone (4 characters at least), open a test person (not staff, not
you). Expect masked phone and email, devices and "Account actions". "Sign out of all devices", "Suspend account",
"Restore account": each asks for a reason and a fresh code, then shows a result ("The account is suspended and every
sign-in has ended."). A suspended person cannot sign in on the phone; after "Restore" they can. Your own and staff
accounts are refused ("This is your own account. ...", "This is a staff account. ..."). [ ] Pass  [ ] Fail

**4.6 Reported review.** Reviews: the review reported in 1.19 is listed; decide it with a note. [ ] Pass  [ ] Fail

## 5. Languages and looks

Set these in the apps under Account (consumer) or More (business): "Language", the calendar, the time (Ethiopian or
standard), and appearance (system, light, dark). On the web use the language switch and the browser dark mode. Large
text: iPhone Settings, Accessibility, Display & Text Size, Larger Text, to the largest; Android Settings, Display, Font
size and Display size, to the largest. Reopen the app.

For each box walk four screens: Explore, an event page with its "Get tickets" bar, the ticket pass, and (business) the
Check-in tab (web: the event page). Look for cut-off words, overlapping text, buttons you cannot press, unreadable text,
a shrinking QR code, English words inside Amharic, wrong times. Tick a box only if all four were fine.

| Look | Consumer app | Business app | Web console |
| --- | --- | --- | --- |
| English, light | [ ] | [ ] | [ ] |
| English, dark | [ ] | [ ] | [ ] |
| Amharic, light | [ ] | [ ] | [ ] |
| Amharic, dark | [ ] | [ ] | [ ] |
| English, text at 200 percent | [ ] | [ ] | [ ] |
| Amharic, text at 200 percent | [ ] | [ ] | [ ] |
| Smallest phone you have | [ ] | [ ] | n/a |

**5.1 Both calendars and clocks.** Set the calendar to Ethiopian and the time to Ethiopian. Expect dates and times in
both systems, in Addis Ababa time, on events and bookings. Check one time near midnight and one near noon.
[ ] Pass  [ ] Fail

**5.2 Prices.** "Br 200" style, no ".00" in lists, no other currency symbol. [ ] Pass  [ ] Fail

## 6. Offline and bad network

**6.1 Consumer app offline.** Airplane mode, open the app. Expect Bookings to say "You're offline. Tickets still open
here; appointments need a connection."; the ticket pass still opens with its QR code (what a person shows at a door
with no signal). A review offline: "No connection. Your review was not sent." [ ] Pass  [ ] Fail

**6.2 Slow network.** Move far from the Wi-Fi. Expect skeleton loading, a retry button on errors, no frozen screen, and
no double purchase if you tap Pay twice. [ ] Pass  [ ] Fail

**6.3 Connection lost during payment.** Start a payment, turn Wi-Fi off after tapping Pay on the stub, turn it on again.
Expect the order ends paid with tickets, or released: never a charge without tickets. Use a buyer ending `0005` (pays,
no notice) once: the order must still become paid. [ ] Pass  [ ] Fail

**6.4 Scanner offline for a long time.** Keep the scanner offline for ten minutes with the screen locking, scan a few,
close and reopen the app, then reconnect. Expect nothing lost and all scans sent. [ ] Pass  [ ] Fail

**6.5 Wrong phone clock.** Set the scanner phone's date a day wrong. Expect the warning "This phone's clock is ... off"
and no wrong admissions. Set it back. [ ] Pass  [ ] Fail

## 7. What to hand to a native Amharic speaker

Give the reviewer the folder [docs/i18n-review/](../i18n-review/README.md): start with `SUMMARY.md`, then the five
batches (`1-consumer-app`, `2-business-app`, `3-console-web`, `4-admin-verification`, `5-backend-texts`). Each comes as
a `.md` to read and a `.csv` to correct in a spreadsheet; only the `amharic` column is edited. Also ask the reviewer to
hold a phone and do steps 1.1 to 1.10 and 2.1 to 2.8 in Amharic, because length and line breaks only show on a real
screen. They write down every text that is unnatural, rude, wrong in meaning, or too long for its button. The signed
sheet is the gate `TRANSLATIONS_REVIEWED` ([activation-gates.md](activation-gates.md)).
[ ] Handed over, date: ______  [ ] Corrections received  [ ] Corrections applied (developer)

## Results sheet

One row per step. Result: P (pass), F (fail), S (skipped, say why). Screenshot: Y or N.

| Step | Result | Notes | Screenshot |
| --- | --- | --- | --- |
| 0.1 build | | | |
| 0.3 apps reach the backend | | | |
| 0.5 codes visible | | | |
| 1.1 sign in | | | |
| 1.2 wrong code, resend | | | |
| 1.3 Explore, scope switch | | | |
| 1.4 event page | | | |
| 1.5 event states | | | |
| 1.6 buy 2 tickets | | | |
| 1.7 sandbox payment | | | |
| 1.8 order held, released | | | |
| 1.9 tickets just taken | | | |
| 1.10 ticket pass, brightness | | | |
| 1.11 give a ticket | | | |
| 1.12 Saved | | | |
| 1.13 booking and deposit | | | |
| 1.14 time just taken | | | |
| 1.15 reschedule | | | |
| 1.16 cancel, refund wording | | | |
| 1.17 waitlist offer | | | |
| 1.18 review an event | | | |
| 1.19 report a review | | | |
| 1.20 change phone | | | |
| 1.21 change email | | | |
| 1.22 devices | | | |
| 2.1 pair scanner | | | |
| 2.2 camera permission | | | |
| 2.3 scan valid | | | |
| 2.4 already used | | | |
| 2.5 wrong event, date, void | | | |
| 2.6 find by hand | | | |
| 2.7 offline scan | | | |
| 2.8 sync, double entry | | | |
| 2.9 unreadable files | | | |
| 2.10 revoked phone | | | |
| 2.11 sell with cash | | | |
| 2.12 sold out at door | | | |
| 2.13 partial refund | | | |
| 2.14 drawer open, close | | | |
| 2.15 walk-in | | | |
| 2.16 Today, Calendar, class | | | |
| 2.17 checkout with tip | | | |
| 3.1 event, cover, alt text | | | |
| 3.2 ticket types | | | |
| 3.3 publish | | | |
| 3.4 segment live preview | | | |
| 3.5 campaign conversions | | | |
| 3.6 series pass refund | | | |
| 3.7 verification submit | | | |
| 3.8 booking widget | | | |
| 3.9 ticket widget | | | |
| 4.1 staff sign in | | | |
| 4.2 market readiness | | | |
| 4.3 verification queue | | | |
| 4.4 support settings | | | |
| 4.5 people actions | | | |
| 4.6 reported review | | | |
| 5 looks matrix (ticks of 20) | | | |
| 5.1 calendars and clocks | | | |
| 5.2 prices | | | |
| 6.1 app offline | | | |
| 6.2 slow network | | | |
| 6.3 payment drops | | | |
| 6.4 scanner offline long | | | |
| 6.5 wrong clock | | | |
| 7 Amharic review handed over | | | |

Tester: ______  Date: ______  App versions: consumer ______  business ______  Backend version or date: ______
