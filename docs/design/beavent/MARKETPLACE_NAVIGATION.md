# Beavent marketplace navigation and information architecture

**Status:** v2, 3 Dec 2026. Explore, Search and Saved are split into two scopes, **Beauty** and **Events**, with no "All" scope that mixes them (owner decision, 3 Dec 2026; see §1, §2.3, §5.1). v1: 19 Nov 2026.
**Scope:** the consumer app (`public-mobile`), the business app (`business-mobile`, "Business mode" below) and the web platform's navigation. Screen IDs: `C-` shared screens (specified here), `S-` services ([SERVICES_MARKETPLACE_DESIGN.md](SERVICES_MARKETPLACE_DESIGN.md)), `E-` events ([EVENTS_MARKETPLACE_DESIGN.md](EVENTS_MARKETPLACE_DESIGN.md)), `B-` Business mode, `P-` partner portal.
**Current code:** `apps/public-mobile` has the four tabs and the Beauty side of Explore (see "Implemented so far" in §3.1). The Events scope, the event page (E-05) and the ticket flow are not built in the app yet; only the ticket wallet (in Bookings) exists.

---

## 1. Information architecture

```
Beavent (one account, one app)
├── Consumer mode
│   ├── Explore ─────────────── C-1  (two scopes, never mixed: Beauty · Events)
│   │   ├── Search ──────────── C-2  → Results: S-02 (places) / E-03 (events), Map S-03 / E-03
│   │   ├── Category landing ── S-02 / E-02
│   │   ├── Venue profile ───── S-04 → Service sheet S-05 → Booking flow S-06…S-10 → C-7 → Confirmation S-10b
│   │   ├── Event page ──────── E-05 → Ticket flow E-06…E-09 → C-7 → Confirmation E-10
│   │   └── Organizer profile ─ E-15
│   ├── Saved ───────────────── C-3  (places, events, professionals)
│   ├── Bookings ────────────── C-4  (appointments + tickets on one timeline: Upcoming · Past)
│   │   ├── Appointment ─────── S-11 → Reschedule S-12, Cancel S-13, Review S-16
│   │   └── Ticket order ────── E-12 → Ticket pass E-11, Transfer E-13, Refund E-14, Review E-18
│   ├── (Inbox) ─────────────── added when messaging ships (§2.4)
│   └── Account ─────────────── C-5  → Profile, Addresses, Preferences, Notifications C-8, Help, "Beavent for business" (opens the web console)
├── Sign-in (sheet, on demand) ─ C-6
(separate app, apps/business-mobile) Business: B-1 Today/Schedule · B-2 Calendar · B-3 Check-in · B-4 Sales · B-5 More
```

Three ideas carry the structure:
1. **Discovery is one tree with two branches that are never mixed.** Explore, Search, Results and Saved are scoped: **Beauty** shows `discovery.listings.kind = LOCATION`, **Events** shows `kind = EVENT`. There is no "All" scope and no mixed list, because the two have different intents, filters, cards and units (a time slot with a person versus a dated event with tickets). Both branches still share one account, one tab bar and one Bookings timeline; nothing forks into separate apps.
2. **Everything you have planned is in one place.** Bookings interleaves appointments and tickets by date, because "what am I doing on Saturday?" is one question.
3. **Detail and checkout are above the tabs.** Profiles, event pages and flows are pushed over the tab bar (DD3), so their sticky action bars own the bottom of the screen.

## 2. Bottom navigation recommendation

### 2.1 Recommendation

**Pilot (Stage 10): four tabs — Explore · Saved · Bookings · Account.**
**When in-app messaging ships (Inbox, doc 02 §2.12): five tabs — Explore · Saved · Bookings · Inbox · Account.**

| Tab | i18n key | Icon (outline / filled when selected) | Root screen | Badge |
|---|---|---|---|---|
| Explore | `nav.explore` (exists) | magnifying glass | C-1 | — |
| Saved | `nav.saved` (new) | heart | C-3 | — |
| Bookings | `nav.bookings` (exists; the Amharic UI shows the English word "Bookings" — decision Q2) | calendar | C-4 | Dot when something needs action (payment pending, request answered, review requested) |
| Inbox (later) | `nav.inbox` (new) | message bubble | Conversations + notifications | Unread count |
| Account | `nav.account` (exists) | person circle | C-5 | Dot when profile/verification needs attention |

`nav.tickets` (exists) stays as the label of the Tickets filter inside Bookings; it is not a tab.

### 2.2 Why this structure

1. **It matches the product's central claim** — one app for a nail appointment on Friday and a concert on Saturday (doc 02 §3.9). A single Bookings tab is the clearest expression of that; separate "Appointments" and "Tickets" tabs would make Beavent feel like two apps sharing a tab bar.
2. **It matches what the codebase already anticipated.** The i18n catalogue already contains `nav.explore`, `nav.bookings`, `nav.tickets`, `nav.account`. The recommendation reuses three of them and repurposes `nav.tickets` as a filter.
3. **Saved earns a tab** because both benchmarks show saving is a core loop: events are saved days or weeks before buying (Eventbrite's "Likes"), and people re-book favourite professionals (Fresha favourites; `discovery.saved_items` supports professionals as well as listings).
4. **Search is not a tab.** The search field is the first thing on Explore (one tap away, same as a tab), and a separate Search tab would duplicate Explore. This follows the Airbnb/Fresha pattern rather than Eventbrite's separate Search tab.
5. **Tickets at the door stay one tap away** without a Tickets tab: the Bookings tab opens on Upcoming with the **Next up** item first, and its primary action is "Show ticket". Tickets are cached for offline use, so this works with no signal ([EVENTS E-11](EVENTS_MARKETPLACE_DESIGN.md#e-11-ticket-pass-qr)).
6. **Four tabs fit Amharic labels** at 360 dp with the 14 px Ge'ez minimum; five still fit (≈ 72 dp per tab). Six would not.
7. **No empty tabs at launch.** Inbox waits for real two-way messaging; until then notifications live in Account (C-8) and are pushed to the device.

### 2.3 Alternatives considered

| Option | Tabs | Why not |
|---|---|---|
| Vertical tabs | Explore · Bookings (appointments) · Tickets · Account | Splits "my plans" by vertical; two half-empty tabs for most users; contradicts the one-product decision. Kept as the fallback if user research shows people can't find tickets in Bookings |
| Eventbrite-style | Explore · Search · Saved · Tickets · Account | Separate Search duplicates Explore; no home for appointments |
| Mode switch at the top | Services ⇄ Events toggle with **separate tab sets** | Two apps in one binary; doubles navigation code; hides cross-vertical value (spa retreats, salon masterclasses). Not the same as the scope control chosen below, which keeps one tab bar |
| "All" scope on Explore (a mixed feed) | Same four tabs; scopes All · Services · Events | **Rejected 3 Dec 2026.** A nail appointment and a concert are different decisions with different filters (service, professional, time slot versus date, venue, ticket price); a mixed feed dilutes both and nobody can predict what the first screen shows. Replaced by two scopes and no mixed view |
| Scoped Explore (**chosen, 3 Dec 2026**) | Same four tabs; a two-way scope control **Beauty · Events** at the top of Explore, Search and Saved | Gives the landing screen two clear options without a second tab bar. Bookings stays one timeline (§5.4). Cross-vertical content is reached from detail pages ("Events at this venue"), not a mixed feed |
| Five tabs at pilot with an empty Inbox | — | An empty tab is a broken promise; adds nothing until messaging exists |

### 2.4 Phasing

| Stage | Tabs | Notes |
|---|---|---|
| 2–6 (internal builds) | Explore (minimal: recently viewed, deep-link entry), Bookings, Account | Discovery API arrives in Stage 8; customers arrive by direct links |
| 8 → pilot | Explore · Saved · Bookings · Account | Full discovery. Explore, Search and Saved show the scope control (Beauty · Events) once the Events scope exists in the app; until then the control is hidden and Explore is Beauty only |
| After messaging (Stage 11) | + Inbox | Notifications move from Account to Inbox |

## 3. Routes

### 3.1 Mobile route map (Expo Router, proposed)

Typed routes are on (`experiments.typedRoutes`). Groups keep URLs clean; `(consumer)` contains the tabs, everything else is a sibling of the tab group in the root stack so it covers the tab bar.

```
apps/public-mobile/src/app/
├── _layout.tsx                         Root Stack: preferences, API/query client, theme from tokens, splash
├── (consumer)/
│   ├── _layout.tsx                     NativeTabs: explore · saved · bookings · account
│   ├── explore/_layout.tsx             Stack inside the tab (tab bar stays visible)
│   ├── explore/index.tsx               C-1 Explore
│   ├── explore/results.tsx             S-02 / E-03 results (query, scope = beauty or events, filters in params)
│   ├── explore/category/[code].tsx     S-02 / E-02 category landing
│   ├── saved/index.tsx                 C-3
│   ├── bookings/index.tsx              C-4
│   └── account/{index,profile,addresses,preferences,notifications,help}.tsx   C-5, C-8
├── search.tsx                          C-2 (full-screen modal, fade)
├── place/[slug]/index.tsx              S-04 venue profile        (slug = listing slug)
├── place/[slug]/reviews.tsx            S-16 reviews list
├── place/[slug]/gallery.tsx            Full-screen gallery viewer
├── event/[slug]/index.tsx              E-05 event page
├── organizer/[slug].tsx                E-15 organizer profile
├── book/[locationId]/_layout.tsx       Booking flow modal stack (S-06 … S-10b)
│   └── {services,professional,time,review,done}.tsx
├── tickets/[eventId]/_layout.tsx       Ticket flow modal stack (E-06 … E-10)
│   └── {dates,select,details,review,done}.tsx
├── pay/[orderId].tsx                   C-7 payment waiting / redirect return
├── appointment/[id].tsx                S-11
├── order/[id].tsx                      E-12 ticket order
├── ticket/[id].tsx                     E-11 ticket pass (full-screen)
├── review/[kind]/[id].tsx              S-16 / E-18 write a review (kind = appointment | order)
├── sign-in.tsx                         C-6 (modal sheet presentation)
```

**Scope.** Explore, Search and Results take `scope=beauty|events` as a route parameter; on Explore and Search it defaults to the last scope used (first launch: Beauty); on Results a missing `scope` means Beauty (as on the web) and Events is always named. `discovery.listings` is queried with `kind=LOCATION` (Beauty) or `kind=EVENT` (Events); the search API never returns both in one response for the app.

The business app is a separate project (`apps/business-mobile`): `src/app/(tabs)/{index (Schedule), more}.tsx` today,
with `calendar`, `check-in` and `sales` added by their stages (§6).

**Implemented so far:** `(tabs)/index.tsx` (Explore: location, search entry, categories, groups of places), `search.tsx` (C-2, full-screen modal with a fade), `map.tsx` (S-03, pushed from Results), `results.tsx` (S-02, pushed over the tabs; also serves category pages as `?category=CODE`; the tab bar is covered rather than kept, a deviation from §3.1's `explore/` stack), `(tabs)/bookings.tsx` (appointments and, from 3 Dec 2026, the ticket wallet: offers sent to the person and their tickets), `ticket/[id]/index.tsx` (E-11 the ticket pass, pushed over the tabs) with `ticket/[id]/give.tsx` (E-13 give a ticket) and `ticket-offer/[id].tsx` (E-13 recipient side, accept or decline; the plan's `order/[id]?transfer=` deep link is not built, see G21), `(tabs)/account.tsx`, `sign-in.tsx` (modal) in `public-mobile`; Business mode (Schedule, More) moved to `apps/business-mobile` on 24 Nov 2026. The tab group is named `(tabs)` rather than `(consumer)`. **Status (3 Dec 2026):** built in `public-mobile`: the scope control (`ScopeTabs`, shared with Search and Saved through `useScope`), Explore with the Beauty and Events scopes (`components/marketplace/explore-beauty.tsx`, `explore-events.tsx`), Events in Search (suggestions and recents per scope) and Results (EventResultRow, date chips, no map pill), Saved with both scopes (the Events side is an empty state: the API saves places only), and a read-only event page (`e/[organizer]/[event].tsx`, E-05) whose one action opens the web page to buy. **Not built yet:** the ticket flow in the app (E-06…E-10), the organizer page (E-15), the "This weekend" and date-range chips, Events filters beyond the date, saving events.

Template files removed in that change (kept here for the record): `src/app/explore.tsx`, `src/components/app-tabs.web.tsx` "Expo Starter" bar, `hint-row.tsx`, `web-badge.tsx`, starter images (A4).

### 3.2 Web marketplace URLs (`apps/web/`)

Language prefix stays first (existing `[lang]` segment). Listing URLs reuse `discovery.listings.slug_path`.

| Path | Screen |
|---|---|
| `/{lang}` | C-1 Explore (web home), Beauty scope |
| `/{lang}/events` | C-1 Explore, Events scope (a single event stays `/{lang}/events/{slug}`) |
| `/{lang}/search?q=&scope=beauty&date=&…` | Results for one scope (`scope=events` for events; a missing `scope` means Beauty; list + map side by side ≥ 1024) |
| `/{lang}/{city}/{category}` e.g. `/am/addis-ababa/hair-salons` | SEO category landing (S-02 / E-02) |
| `/{lang}{slug_path}` e.g. `/en/addis-ababa/salon/abeba-beauty-bole` | S-04 venue profile |
| `/{lang}/events/{slug}` | E-05 event page |
| `/{lang}/o/{orgSlug}` | Organizer / brand page (E-15, multi-location brand page) |
| `/{lang}/book/{locationId}/…` and `/{lang}/tickets/{eventId}/…` | Flows (web can use a right-hand panel instead, §8) |
| `/{lang}/account/bookings`, `/{lang}/account/…` | C-4, C-5 |
| `/embed/{book|tickets}/…` | Widgets (Stage 8.6), no site chrome |

### 3.3 Deep links and universal links

- Scheme `beavent://` (already set in `app.json`) plus universal/app links for the web domain (configure when the domain exists). **The same path opens the same screen** on web and in the app: `/{lang}/events/{slug}` → `event/[slug]`; `{slug_path}` → `place/[slug]`.
- Notification and SMS links: appointment reminders → `appointment/[id]`; ticket delivery → `order/[id]`; review requests → `review/[kind]/[id]`; transfer acceptance → `order/[id]?transfer=…`; payment return → `pay/[orderId]`.
- Arriving by link with no history: the back button on the first screen goes to the tab root that owns it (place/event → Explore; appointment/order → Bookings), never closes the app.
- Link to a listing that is unpublished/delisted: a full-screen EmptyState "This page isn't available" + "Explore" (no 404 jargon).

## 4. Navigation behaviour

| Situation | Behaviour |
|---|---|
| Opening a profile, event page, appointment, order | **Push** (slide from the trailing edge), over the tab bar |
| Booking and ticket flows | **Full-screen modal stack** (slide up). Close (×) on the first step; back chevron on later steps |
| Closing a flow with selections made | Confirmation sheet: "Leave booking? Your selections won't be saved." (Leave / Keep booking). After a hold exists: "Leave? The time we're holding for you will be released." |
| Search | Full-screen modal with a fade; Cancel returns to where it was opened |
| Filters, sort, service detail, cancel confirmation, sign-in | **Bottom sheet** |
| After confirmation (booking/tickets) | "Done" dismisses the flow and **switches to the Bookings tab** showing the new item highlighted for 2 s; the profile/event page is removed from the stack |
| Back (iOS swipe, Android back, header back) | Pops one level. Android back on a tab root (not Explore) → Explore; on Explore → exits. In flows: back = previous step; on step 1 = close (with confirmation if needed) |
| Re-tapping the active tab | Scrolls to top; a second re-tap on Explore focuses search |
| Switching scope (Explore, Search, Saved) | Tap the other scope. Same screen, no push: the content swaps in place with a 150 ms fade (instant with reduced motion). **Each scope keeps its own scroll position, filters and search text; the location is shared by both.** The last scope used is remembered on the device (first launch: Beauty). The scope is a route parameter (`?scope=beauty` or `?scope=events`), so a link, a notification or Back restores it |
| Tab state | Each tab keeps its own stack and scroll position when switching tabs |
| Predictive back (Android) | Disabled today (`predictiveBackGestureEnabled: false` in `app.json`); keep disabled until flows are tested with it |
| Sign-in gating (DD10) | Browsing, search, profiles, event pages: open. Save, confirm booking, checkout, follow, review: open the sign-in sheet (C-6) and **continue the original action** after success |
| Web | Browser back works through every step (each step has a URL); flows on desktop open as a right-hand panel on the detail page |

## 5. Shared screens

Each spec: purpose · layout · content and data · actions · navigation · states · responsive · interaction details.

### 5.1 C-1 Explore

**Purpose.** Start any plan: search, browse by category or date, return to favourites, and see what's next.

**Scope control.** Two equal-width text tabs under the search field, **Beauty · Events** (`ScopeTabs`, [COMPONENT_GUIDELINES §5.3](COMPONENT_GUIDELINES.md), now two items), sticky with the search field. Exactly one is selected; **there is no "All"** (owner decision, 3 Dec 2026: the two are never mixed). Labels `explore.scope.beauty` and `explore.scope.events` (English "Beauty" and "Events"; Amharic strings are written with the rest of the catalogue). The search placeholder follows the scope ("Search services or places" / "Search events"). **Beauty** covers salons, barbers, spas, nail and lash studios, at-home professionals and other bookable services (`LOCATION` listings, [S-01](SERVICES_MARKETPLACE_DESIGN.md#s-01-explore--services-scope)); **Events** covers events, classes and workshops (`EVENT` listings including `CLASS_SERIES`, [E-01](EVENTS_MARKETPLACE_DESIGN.md#e-01-explore--events-scope)). Switching behaviour is in §4.

**Layout, Beauty scope (360 dp):**
```
┌──────────────────────────────────────┐
│ Bole, Addis Ababa ▾                  │  location selector (scrolls away)
│ ┌──────────────────────────────────┐ │
│ │ ⌕  Search services or places     │ │  SearchField entry  ┐ sticky
│ └──────────────────────────────────┘ │                     │
│  Beauty        Events                │  ScopeTabs          ┘
│ ──────                               │
│ ▌Tomorrow · ጠዋት 3:00 (9:00)           │  Next-up row (only if an appointment is within 48 h)
│ ▌Box braids · Abeba Beauty Directions›│
│                                      │
│ (Hair) (Braids) (Nails) (Brows) (Ma… │  CategoryChips (`SERVICE`, most used first)
│                                      │
│ Top-rated near you           See all │  Section (title2)
│ ┌────────────┐ ┌──────────          │  VenueCard rail
│ │  2:1 image │ │                     │
│ └────────────┘ └──────────          │
│ Abeba Beauty · Bole                  │
│ ★ 4.8 · from Br 350                  │
│ …                                    │
├──────────────────────────────────────┤
│  Explore   Saved   Bookings  Account │  tab bar (gradient pill on the active tab)
└──────────────────────────────────────┘
```

**Layout, Events scope (360 dp):**
```
┌──────────────────────────────────────┐
│ Bole, Addis Ababa ▾                  │
│ ┌──────────────────────────────────┐ │
│ │ ⌕  Search events                 │ │  SearchField entry  ┐ sticky
│ └──────────────────────────────────┘ │                     │
│  Beauty        Events                │  ScopeTabs          ┘
│                ──────                │
│ ▌Tonight · ማታ 2:00 (20:00)            │  Next-up row (only if a ticket is within 48 h)
│ ▌Addis Jazz Night      Show ticket › │
│                                      │
│ (Today) (Weekend) (Music) (Food) (…  │  Date chips + CategoryChips (`EVENT`)
│                                      │
│ This weekend                 See all │  Section (title2)
│ ┌────────────┐ ┌──────────          │  EventCard rail
│ │  2:1 image │ │                     │
│ └────────────┘ └──────────          │
│ Sat, Tahsas 6 · ማታ 2:00               │
│ Addis Jazz Night                     │
│ Fendika · from Br 500                │
│ …                                    │
├──────────────────────────────────────┤
│  Explore   Saved   Bookings  Account │
└──────────────────────────────────────┘
```

**Modules by scope** (order fixed; a module is hidden when it has fewer than 3 items, DD12; maximum 6 modules):

| Beauty ([S-01](SERVICES_MARKETPLACE_DESIGN.md#s-01-explore--services-scope)) | Events ([E-01](EVENTS_MARKETPLACE_DESIGN.md#e-01-explore--events-scope)) |
|---|---|
| Next up (appointments only) | Next up (tickets only) |
| Category chips (`SERVICE`) | Date chips + category chips (`EVENT`) |
| Book again (signed in, past visits) | From organizers you follow |
| Top-rated near you | This weekend |
| Available today | Popular in {city} |
| At-home professionals (if `AT_HOME_SERVICES` enabled) | Classes & workshops (`CLASS_SERIES` + `EDUCATION`) |
| New on Beavent | Free events · Online events |

When a scope has little inventory (pilot), modules that fall below 3 items disappear and a single vertical list ("All places in Addis Ababa" or "All events in Addis Ababa", rows S-02 / E-03 style) fills the screen instead, so the screen never shows one-card rails or a near-empty page. If a scope has **no** listings in the area at all (expected for Events early in the pilot), it shows its EmptyState (see States), not empty rails.

**Cross-over without mixing.** Beauty and events are linked from detail pages, not from a mixed feed: a venue profile shows "Events at this venue" when it has at least one upcoming event, and a salon masterclass links to the venue's profile.

**Data.** `discovery.listings` via the Stage 8 search API (title, image, rating, `price_from_minor`, `next_available_at` / `next_starts_at`, `geo`, `admin_area_path`, `attributes`); the user's upcoming plans; saved items; categories `GET /v1/ref/categories`.

**Actions.** Primary: search. Secondary: chips, "See all" (→ results with the module's filter), cards (→ S-04 / E-05), save on cards, location selector (sheet: "Use my location" + sub-city list from admin areas, recent areas).

**States.**
- Loading: skeleton of search field + chips + two rails (image boxes + 3 text bars). Search field and scope tabs are interactive immediately.
- Empty market / no results for the area (per scope): EmptyState "Nothing listed in Kirkos yet" (Beauty) or "No events in Kirkos yet" (Events) + "Show all of Addis Ababa". The scope control stays usable; Explore never jumps to the other scope by itself.
- Error: ErrorState in the content area; search still works.
- Offline: OfflineBanner; show the last cached feed (up to 24 h old) with "Updated 2 h ago" `caption`; Next up still works from the offline cache.
- Signed out: no Book again / Following modules; nothing else changes.

**Responsive.** ≥ 600 dp: rails become 2-up grids per module (no horizontal scroll), max width 800. Web ≥ 1024: search becomes a large inline field with "What / Where / When" segments (Airbnb-style), modules as 4-up grids.

**Interaction.** Location defaults to the last chosen area, else the device location (asked only when the user taps "Use my location" — never on first launch), else the market's main city. Pull to refresh. Rails lazy-load images only when within one screen of the viewport.

### 5.2 C-2 Search

**Purpose.** Find a specific thing fast, in any script.

**Layout.** Active SearchField at top with Cancel; the same two scope tabs under it (**Beauty · Events**, preselected from Explore; there is no All); below, content depends on input:
- **Empty input:** Recent searches (rows with a clock icon; "Clear" tertiary; this scope only), Popular categories (chips for the scope), and a quick row: "Near me now" (services open now nearby) in Beauty, "This weekend" in Events.
- **Typing (≥ 2 Latin chars or 1 Ge'ez syllable):** suggestions grouped under `label` headers, max 3 each, with the matched text in `bodyStrong`: Beauty shows Categories, Places, Professionals; Events shows Categories, Events, Organizers. Transliteration is handled server-side (doc 06 §5.5): "bole" and "ቦሌ" give the same results.
- **Submit:** goes to Results of the scope: S-02 (Beauty) or E-03 (Events). There is **no mixed results list**. When a query has no results in this scope, the empty state offers one tap to run the same search in the other scope ("Search 'jazz' in Events"), which switches the scope explicitly.

**States.** No suggestions → "Search for '…'" row still submits. Network error while typing → keep showing recent searches, no error flash; error only on submit. Offline → "Search needs a connection" inline.

**Interaction.** Keyboard opens on entry; scrolling suggestions dismisses the keyboard; the voice/microphone button is not included (no reliable Amharic speech recognition — revisit later).

### 5.3 C-3 Saved

**Purpose.** Come back to places, events and professionals the user cares about.

**Layout.** `tabRoot` header "Saved"; the same two scope tabs as Explore, **Beauty · Events** (the scope last used). A scope with nothing saved still shows, with its own empty state. There is no mixed list. Content:
- **Beauty:** Places as VenueResultRows without the services sub-list, then Professionals as ListRows (avatar 56, name, venue name, "Book" `secondary` `sm` → booking flow with that professional preselected), as two sections under `label` headers.
- **Events:** upcoming events first (sorted by date) as EventResultRows; past events move to a collapsed "Past events" section at the bottom.

**States.** Signed out: EmptyState "Save places and events you like" + "Sign in" (`primary`). Empty: "Nothing saved yet" + "Tap the heart on any place or event to save it here." + "Explore". Offline: cached list, remove/save disabled with explanation. Sold-out/cancelled saved events show their StatusLabel.

**Interaction.** Unsave by tapping the heart → row stays with "Removed" + Undo toast; it disappears on leaving the screen. Saving from anywhere shows a toast "Saved" with "View" action. Following an organizer (E-15) is separate from saving and is listed in Account → Following (not here), to keep Saved about things you might book.

### 5.4 C-4 Bookings

**Purpose.** Everything you have planned or done, appointments and tickets together.

**Not a discovery screen.** Bookings keeps appointments and tickets on one timeline (DD2) and has **no scope tabs**: it is the person's own plans, not a feed to browse, and "what am I doing on Saturday?" is one question. The Appointments / Tickets chips below only filter that one list.

**Layout:**
```
┌──────────────────────────────────────┐
│ Bookings                             │  title1 (tabRoot)
│ ( Upcoming │  Past )                 │  SegmentedControl
│ (All) (Appointments) (Tickets)       │  chips, only if both kinds exist
│                                      │
│ ▌┌──────────────────────────────┐    │  Next up (PlanRow large, champagne bar)
│ ▌│ 2:1 event image               │    │
│ ▌└──────────────────────────────┘    │
│ ▌Tonight · ማታ 2:00 (20:00)            │
│ ▌Addis Jazz Night · Fendika          │
│ ▌[ Show ticket ]                     │
│                                      │
│ Saturday, Tahsas 6                   │  day header (label, both calendars)
│ ┌──┐ Box braids, Wash & blow-dry   › │  PlanRow
│ │SAT│ Abeba Beauty · ጠዋት 3:00 (9:00)   │
│ │ 6│ Pending payment                 │  StatusLabel (warning)
│ └──┘                                 │
│ ─────────────────────────────────    │
│ …                                    │
└──────────────────────────────────────┘
```

**Content.** Upcoming: appointments with status `REQUESTED`, `PENDING_PAYMENT`, `CONFIRMED`, `ARRIVED`, `IN_PROGRESS`; ticket orders with valid tickets for future occurrences; postponed events. Grouped by local date of the venue/occurrence. Past: completed, cancelled, no-show appointments and past/cancelled/refunded ticket orders, newest first, with inline actions on the row ("Book again" for appointments, "Leave a review" when eligible and not yet reviewed).

**Actions.** Row → S-11 appointment or E-12 order. Next-up action: "Show ticket" (→ E-11 directly) or "Directions" (appointment). Pending payment rows show "Pay now" `secondary` `sm` until the hold/order expires.

**States.**
- Signed out: EmptyState "Your bookings and tickets live here" + "Sign in" + `tertiary` "Bought tickets without an account? Sign in with the same phone number to see them." (guest orders are claimed after OTP to the same number — plan step 6.4).
- Empty upcoming: "No upcoming plans" + "Explore". Empty past: "Nothing here yet".
- Loading: skeleton rows (date block + 2 bars).
- Offline: OfflineBanner; full Upcoming list from cache (tickets with QR, today's appointments — doc 03 §1.1); actions that need the network (cancel, reschedule, transfer) disabled with "Needs a connection".
- Error: ErrorState with cached data shown if available.

**Interaction.** Pull to refresh; the badge dot on the tab clears when the user opens the item that needed attention. Ticket rows for today move to Next up 3 hours before start.

### 5.5 C-5 Account

**Layout.** Header: avatar 56 + name (`title2`) + phone/email (`label` `textMuted`) → Profile. Then grouped lists (`surface` grouped sections with rows, the only place inset-grouped styling is used):
1. **Your account:** Profile (given name, father's name — optional, labelled "Father's name", never "Surname"; photo; email), Addresses (AddressPicker list), Following (organizers), Payment methods (only when saved instruments exist, P2).
2. **Preferences (§7):** Language, Calendar, Time, Appearance, Data saver, Notifications (C-8).
3. **For business:** if a member → "Switch to {Org name}" (→ Business mode; org picker if several); else "List your business on Beavent" (opens the partner portal sign-up on the web via `expo-web-browser`).
4. **Help and legal:** Help & support, Terms, Privacy, Delete account (with step-up OTP).
5. Sign out (`destructiveTertiary`, centred).

**States.** Signed out: header becomes "Sign in or create an account" with `primary` button; Preferences and Help remain available (language and calendar must work before sign-in).

### 5.6 C-6 Sign-in

**Purpose.** Identify the person with the least friction, at the moment it is needed (DD10). Matches the API: one-time code to phone or email (one step for new and existing people), Google, Apple on iOS (doc 07 §1, step 0.7).

**Flow (bottom sheet, `full` height on phones):**
1. **Start:** title `title1` contextual ("Sign in to confirm your booking" / "Sign in to save" / "Sign in"); PhoneField (market calling code); `primary` "Continue"; divider "or"; `secondary` "Continue with Google"; `secondary` "Continue with Apple" (iOS only); `tertiary` "Use email instead". Legal line `caption`: "By continuing you agree to the Terms and Privacy Policy" with links (current published versions; consent recorded via `/v1/me/consents`).
2. **Code:** "Enter the code sent to 091 123 4567" + "Change" tertiary; CodeField (auto-submit, SMS autofill, resend after 30 s, Telegram fallback when available).
3. **New person only — name:** "What should we call you?" Given name (required), father's name (optional, helper "Helps businesses recognise you"). `primary` "Continue".
4. Sheet closes and **the original action continues** (booking confirmation, save, checkout).

*Implemented (24 Nov 2026):* phone codes on web and in the consumer app, with step 3 for anyone without a name on file (web inline sign-in and booking review, `SignInPanel askName` in the app). Google, Apple, email on the web, the "Change" link and the Telegram fallback are not built yet.

**States/errors.** Wrong code: CodeField error "That code isn't right. 4 tries left." (5 attempts per code). Expired: "This code expired" + "Send a new code". `429 RATE_LIMITED`: Banner "Too many attempts. Try again in 10 minutes." with the remaining time. SMS not arriving after 30 s: show the Telegram/voice options. Google/Apple failure: inline error, phone remains available.
**Step-up** (sensitive actions, `403 STEP_UP_REQUIRED`): the same CodeField in a smaller sheet "Confirm it's you" with the masked destination; never asks for anything else.

### 5.7 C-7 Payment and payment waiting

Payment *method choice* is part of each flow's review step ([S-10](SERVICES_MARKETPLACE_DESIGN.md#s-10-review-and-confirm), [E-09](EVENTS_MARKETPLACE_DESIGN.md#e-09-review-and-pay)) using PaymentMethodList. C-7 is what happens after "Pay":

| Method interaction (doc 07 step 3.3) | Mobile app | Web |
|---|---|---|
| Push prompt (telebirr, CBE Birr, M-PESA via Chapa direct charge) | PaymentWaiting screen (COMPONENT 6.16): "Approve the payment on your phone" | Chapa hosted checkout |
| Redirect / hosted checkout (cards, bank apps) | Opens Chapa checkout in an in-app browser (`expo-web-browser`, already a dependency); returns via `beavent://pay/{orderId}`; then the same checking state | Redirect and return to `/{lang}/pay/{orderId}` "Checking payment…" page |

**States.**
- **Waiting** (polling intent status; WebSocket when available): title, amount, steps, HoldTimer, "I've approved it", "Use another method".
- **Succeeded:** replace with the flow's confirmation screen (S-10b / E-10). Only after server verification (P1: no success UI before the backend says so).
- **Failed / cancelled by customer:** `danger` Banner "Payment didn't go through" + reason when known ("Not enough balance", "You cancelled on your phone") + `primary` "Try again" + `secondary` "Choose another method". The hold stays until it expires.
- **Unknown / slow** (status `UNKNOWN`, poll still running): `warning` Banner "This is taking longer than usual" + "Your time is held until 3:42 PM. We'll send you a message when it's confirmed." + `secondary` "Back to Bookings" (the item shows "Pending payment").
- **Hold expired before success:** sheet "Your time slot was released" / "Your tickets were released"; if payment later succeeds, the backend refunds or re-confirms (doc 03 §3.1 step 6) and the user is notified — the UI never promises the slot after expiry.
- **App backgrounded / killed:** on return, `pay/[orderId]` re-checks immediately; a push notification links back to it.

**Interaction.** No countdown ring; no "Do not close this screen" scare text (it is safe to leave). The amount is shown exactly with minor digits (`ETB 360.00`) since this is a payment surface.

### 5.8 C-8 Notifications

List of notifications (booking confirmed, reminder, ticket delivered, event changed, request answered, review request, refund status) grouped Today / Earlier; each row: one-line title `bodyStrong`, one-line body `label` `textMuted`, time `caption`; unread rows have an 8 dp `primary` dot. Tapping deep-links (§3.3). Settings link at the top right ("Settings" tertiary → notification preferences: channels SMS/Telegram/email/push per category, quiet hours — `comms.preferences`). Empty: "No notifications yet".

## 6. Business app navigation (`apps/business-mobile`)

A separate app (decision D20): owners, staff and organizers install it and sign in with the same account. People who aren't in a business yet see "Create a business on the web". Implemented tabs today (24 Nov 2026): **Today** (B-1), **Calendar** (B-2) and **More** (B-5: "My schedule", preferences, sign out), plus **Walk-in** from Today and **Client details** (`/client/{id}`, plan 2.6) from a visit; **Check-in** (the door scanner, plan 7.3; routes `/checkin`, `/door/scan` and `/door/lookup` over the tab bar) and Sales are built with their stages. The tabs are filtered by what the person may use (8 Dec 2026): see the table.

| Tab | Shown when | Root |
|---|---|---|
| Today (B-1) | Always | Day timeline across staff (or "My schedule" for staff without calendar permissions), arrivals, unpaid balances |
| Calendar (B-2) | `APPOINTMENTS` capability + calendar permission | Day/week by staff or resource |
| Check-in (B-3) | A paired phone, an event assignment, or an organization role that scans, sells or manages tickets (`EVENTS` capability) | "My door events" (event and date) → the event's screen → scanner, box office, drawer, double entries; organizers also Events (Upcoming · Drafts · Past) |
| Sales (B-4) | POS permission (Stage 4) | Checkout/POS |
| More (B-5) | Always | Customers, messages, sales snapshot, own schedule, settings, "Switch to personal" |

Rules: the app has its own tab bar (DD13); a persistent header shows the organization name and location (switchable when the member has several); every Business mode screen shows a thin `primary` 2 px line at the very top of the header so screenshots and staff can tell the mode at a glance; switching back is always in More and in the header's org menu. Door staff with only an event assignment (the `EVENT_STAFF` role) see only Check-in and More and start on Check-in. Signed out, while rights load and when they could not load, every tab shows. Requirements per screen: [SERVICES §9](SERVICES_MARKETPLACE_DESIGN.md#9-provider-facing-mobile-business-mode) and [EVENTS §9](EVENTS_MARKETPLACE_DESIGN.md#9-organizer-facing-requirements).

## 7. Account and preferences

Preferences are app-wide state (fixes A7), stored on the device and synced to the profile when signed in (`/v1/me` PATCH; `iam.users.display_calendar`, `preferred_language`).

| Preference | Options | Default | Effect |
|---|---|---|---|
| Language | አማርኛ · English · Afaan Oromoo (`LANGUAGES`) | Device language negotiated, else Amharic | All UI text; content language fallback chain (doc 06 §5.1) |
| Calendar | Ethiopian · Gregorian | Ethiopian for `am`/`om`, Gregorian for `en` (DD7) | Primary calendar in DateTimeText, DateStrip |
| Time | Ethiopian time · International time | Ethiopian for `am`, international for `en`/`om` | Primary clock in DateTimeText, TimeSlotGrid |
| Appearance | System · Light · Dark | System | Theme |
| Data saver | Off · On | Off (Q10) | Forces `w320` images, disables rail images on cellular (text-only rails), no gallery prefetch |
| Notifications | Per category × channel | Transactional on, marketing off until consent | `comms.preferences`, `crm.customer_consents` |

The language row shows each language in its own name; changing language re-renders immediately without restart.

## 8. Web marketplace navigation

- **Header (desktop):** wordmark left; search ("What · Where · When") centre on Explore, compact search button elsewhere; right: language switch (existing `LanguageSwitch`, restyled as a menu), "For business" link (→ partner portal), Saved, Bookings, avatar menu (or "Sign in"). **Mobile web:** wordmark + search icon + menu; no imitation of the app's tab bar.
- **Flows on desktop:** the venue/event page keeps a sticky right column (360 px) with the booking/ticket box; steps open in that column (services basket, then professional/time) and the review step opens as a centred panel. Each step has its own URL.
- **Footer:** about, help, for business, legal, language, social. Plain text links.
- **Install prompts:** one dismissible smart banner on mobile web ("Open in the Beavent app") — never an interstitial; never on checkout pages.

## 9. Entry points summary

| Need | Entry points |
|---|---|
| Search | Explore search field (C-1); re-tap Explore tab; web header search; "See all" links into results |
| Book a service | Explore, Beauty scope; venue profile "Book now"; a service row's add control; VenueResultRow service lines; Saved professional "Book"; Bookings "Book again" |
| Buy tickets | Explore, Events scope; event page "Get tickets"; EventCard → page; organizer profile event rows; notification links |
| Manage an appointment | Bookings → S-11; reminder notifications/SMS; confirmation "Done" |
| Show a ticket | Bookings Next up "Show ticket"; Bookings → order → pass; ticket delivery link; works offline |
| Profile & account | Account tab; avatar in web header |
| Switch to business | Account → For business; Business header org menu; More tab |
