import assert from "node:assert/strict";
import { test } from "node:test";
import { createTranslator } from "@beavent/i18n";
import {
  addDays,
  attendedDates,
  attendedText,
  dualInline,
  dualClock,
  localDateOf,
  localToInstant,
  partOfDay,
  todayIn,
  durationText,
  openStatus,
  pick,
  policySentences,
  priceText,
  termsSentences,
  QUIET_PRESETS,
  smsSegments,
  quietChoice,
  inboxAppRoute,
  inboxBodyText,
  inboxBusinessLink,
  inboxTime,
  inboxWebPath,
  quietHoursText,
  ratingLine,
  ratingShares,
  reviewedService,
  reviewScopeOf,
  reviewScopes,
  visitedText,
  weekHours,
  type Venue,
  type VenueVariant,
} from "../src/index.ts";

const variant = (over: Partial<VenueVariant>): VenueVariant => ({
  id: "v",
  name: {},
  durationMinutes: 60,
  priceType: "FIXED",
  priceMinMinor: 45_000,
  priceMaxMinor: 45_000,
  currency: "ETB",
  ...over,
});

const venue = (over: Partial<Venue> = {}): Venue =>
  ({
    businessSlug: "b",
    businessName: "B",
    description: {},
    category: {},
    locationId: "l",
    locationSlug: "l",
    locationName: "L",
    timezone: "Africa/Addis_Ababa",
    serviceMode: "ON_PREMISES",
    area: {},
    closedOnPublicHolidays: true,
    hours: [
      { isoWeekday: 2, opensAt: "09:00:00", closesAt: "12:00:00" },
      { isoWeekday: 2, opensAt: "14:00:00", closesAt: "18:00:00" },
    ],
    upcomingClosures: [],
    onlineBooking: true,
    listed: false,
    gallery: [],
    groups: [],
    team: [],
    policy: {
      requiresApproval: false,
      allowPayAtVenue: true,
      depositMode: "NONE",
      cancellationWindowMinutes: 1440,
    },
    otherLocations: [],
    ...over,
  }) as Venue;

const en = createTranslator("en");
/** Currency formatting uses a no-break space between symbol and number. */
const plain = (text: string | null) => text?.replace(/\u00a0/g, " ") ?? null;
const am = createTranslator("am");

test("text falls back from the reader's language to English to anything", () => {
  assert.equal(pick({ am: "ሹሩባ", en: "Braids" }, "am"), "ሹሩባ");
  assert.equal(pick({ en: "Braids" }, "am"), "Braids");
  assert.equal(pick({ om: "Marfaa" }, "en"), "Marfaa");
  assert.equal(pick({}, "en"), "");
});

test("prices show 'from' for ranges and 'from' prices, never .00", () => {
  assert.equal(plain(priceText([variant({})], "en", en)), "Br 450");
  assert.equal(
    plain(
      priceText([variant({}), variant({ priceMinMinor: 60_000, priceMaxMinor: 60_000 })], "en", en),
    ),
    "from Br 450",
  );
  assert.equal(plain(priceText([variant({ priceType: "FROM" })], "en", en)), "from Br 450");
  assert.equal(
    plain(priceText([variant({ priceMinMinor: 45_000, priceMaxMinor: 60_000 })], "en", en)),
    "from Br 450",
  );
  assert.equal(plain(priceText([variant({})], "am", am)), "ብር 450");
});

test("durations span variants", () => {
  assert.equal(durationText([variant({ durationMinutes: 45 })], en), "45 min");
  assert.equal(
    durationText([variant({ durationMinutes: 210 }), variant({ durationMinutes: 300 })], en),
    "3 h 30 min – 5 h",
  );
});

test("clock times come in both conventions, the reader's first", () => {
  assert.deepEqual(dualClock("09:00", "am"), { primary: "ጠዋት 3:00", secondary: "9:00 AM" });
  assert.equal(dualClock("09:00", "en").primary, "9:00 AM");
  assert.equal(dualClock("18:00", "am").primary, "ማታ 12:00");
});

test("a week of hours keeps split shifts and marks missing days closed", () => {
  const week = weekHours(venue());
  assert.equal(week.length, 7);
  assert.deepEqual(week[1]!.ranges, [
    { opens: "09:00", closes: "12:00" },
    { opens: "14:00", closes: "18:00" },
  ]);
  assert.deepEqual(week[0]!.ranges, []);
});

test("open status follows the venue's zone, split shifts and closures", () => {
  // Tuesday 2026-12-01: 10:00 Addis Ababa = 07:00 UTC.
  assert.deepEqual(openStatus(venue(), new Date("2026-12-01T07:00:00Z")), {
    open: true,
    until: "12:00",
    today: 2,
  });
  // The lunch gap: 12:30 local.
  assert.equal(openStatus(venue(), new Date("2026-12-01T09:30:00Z")).open, false);
  // 23:30 UTC on Monday is already Tuesday 02:30 there: closed, but "today" is Tuesday.
  assert.deepEqual(openStatus(venue(), new Date("2026-11-30T23:30:00Z")), {
    open: false,
    today: 2,
  });
  // An announced closure covers the open hours.
  const closed = venue({
    upcomingClosures: [{ startsAt: "2026-12-01T00:00:00Z", endsAt: "2026-12-02T00:00:00Z" }],
  });
  assert.equal(openStatus(closed, new Date("2026-12-01T07:00:00Z")).open, false);
});

test("policies read as plain sentences", () => {
  const sentences = policySentences(
    venue({
      policy: {
        requiresApproval: true,
        allowPayAtVenue: true,
        depositMode: "PERCENT",
        depositPercent: 20,
        cancellationWindowMinutes: 1440,
        lateCancelFeePercent: 50,
      },
    }),
    "en",
    en,
  );
  assert.deepEqual(sentences, [
    "Free cancellation up to 24 h before",
    "A deposit of 20% is needed to book",
    "Pay at the venue",
    "Bookings are confirmed by the business",
    "Late cancellation fee: 50%",
  ]);
  assert.deepEqual(
    policySentences(
      venue({ policy: { ...venue().policy, depositMode: "FULL", cancellationWindowMinutes: 0 } }),
      "en",
      en,
    ),
    ["Payment in full is needed to book"],
  );
});

test("booking terms read with the exact end of free cancellation and the late fee", () => {
  const terms = {
    cancellationWindowMinutes: 1440,
    freeCancellationUntil: "2026-12-05T10:00:00Z",
    lateCancelFeePercent: 50,
  };
  const before = new Date("2026-12-01T00:00:00Z");
  const [until, fee, ...rest] = termsSentences(terms, "Africa/Addis_Ababa", "en", en, before);
  assert.match(until!, /^Free cancellation until .*1:00 PM/);
  assert.equal(fee, "After that, a late cancellation fee of 50% applies.");
  assert.equal(rest.length, 0);
  assert.deepEqual(
    termsSentences(
      { ...terms, cancellationWindowMinutes: 0 },
      "Africa/Addis_Ababa",
      "en",
      en,
      before,
    ),
    [],
  );
  // Booked inside the window: no date in the past, just the late fee.
  assert.deepEqual(
    termsSentences(terms, "Africa/Addis_Ababa", "en", en, new Date("2026-12-05T12:00:00Z")),
    ["This time is too close for free cancellation.", "A late cancellation fee of 50% applies."],
  );
});

test("days and parts of the day are counted in the venue's zone", () => {
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2026-03-01", -1), "2026-02-28");
  // 22:30 UTC on 30 November is already 1 December in Addis Ababa.
  assert.equal(localDateOf("2026-11-30T22:30:00Z", "Africa/Addis_Ababa"), "2026-12-01");
  assert.equal(todayIn("Africa/Addis_Ababa", new Date("2026-11-30T22:30:00Z")), "2026-12-01");
  assert.equal(partOfDay("2026-12-01T08:59:00Z", "Africa/Addis_Ababa"), "morning");
  assert.equal(partOfDay("2026-12-01T09:00:00Z", "Africa/Addis_Ababa"), "afternoon");
  assert.equal(partOfDay("2026-12-01T14:00:00Z", "Africa/Addis_Ababa"), "evening");
});

test("a local date and time at the venue is the right instant", () => {
  assert.equal(
    localToInstant("2026-12-01", "09:00", "Africa/Addis_Ababa"),
    "2026-12-01T06:00:00.000Z",
  );
  assert.equal(
    localToInstant("2026-12-01", "01:30", "Africa/Addis_Ababa"),
    "2026-11-30T22:30:00.000Z",
  );
  // A zone with daylight saving: Berlin is UTC+1 in winter, UTC+2 in summer.
  assert.equal(localToInstant("2026-01-15", "10:00", "Europe/Berlin"), "2026-01-15T09:00:00.000Z");
  assert.equal(localToInstant("2026-07-15", "10:00", "Europe/Berlin"), "2026-07-15T08:00:00.000Z");
});

// --- search results --------------------------------------------------------------------------------------------

import {
  distanceText,
  menuLinePrice,
  nextAvailableText,
  resultHref,
  resultMeta,
  resultPrice,
  slugOf,
  type SearchItem,
} from "../src/index.ts";

const item = (over: Partial<SearchItem> = {}): SearchItem => ({
  id: "i",
  kind: "LOCATION",
  title: "Abeba Beauty",
  summary: {},
  imageVariants: {},
  businessSlug: "abeba",
  locationSlug: "bole",
  path: "/abeba/bole",
  category: { en: "Hair salon", am: "የፀጉር ሳሎን" },
  area: { en: "Bole", am: "ቦሌ" },
  ratingCount: 0,
  online: false,
  deliveryModes: [],
  serviceCount: 1,
  menu: [],
  newOnBeavent: false,
  timezone: "Africa/Addis_Ababa",
  ...over,
});

test("distances read in metres below a kilometre and in kilometres above", () => {
  const t = createTranslator("en");
  assert.equal(distanceText(240, "en", t), "240 m");
  assert.equal(distanceText(4, "en", t), "10 m");
  assert.equal(distanceText(1200, "en", t), "1.2 km");
  assert.equal(distanceText(1000, "am", createTranslator("am")), "1 ኪ.ሜ");
});

test("a result row's facts: category, area, distance and price", () => {
  const en = createTranslator("en");
  assert.equal(resultMeta(item({ distanceMeters: 1200 }), "en", en), "Hair salon · Bole · 1.2 km");
  assert.equal(resultMeta(item(), "am", createTranslator("am")), "የፀጉር ሳሎን · ቦሌ");
  assert.equal(
    plain(resultPrice(item({ priceFromMinor: 180_000, currency: "ETB" }), "en", en)),
    "from Br 1,800",
  );
  assert.equal(resultPrice(item({ priceFromMinor: 0, currency: "ETB" }), "en", en), "Free");
  assert.equal(resultPrice(item(), "en", en), null);
  const line = {
    serviceId: "s",
    name: {},
    durationMinutes: 90,
    priceMinor: 220_000,
    priceType: "FROM",
    matches: true,
  } as const;
  assert.equal(plain(menuLinePrice(line, "ETB", "en", en)), "from Br 2,200");
  assert.equal(plain(menuLinePrice({ ...line, priceType: "FIXED" }, "ETB", "en", en)), "Br 2,200");
  assert.equal(menuLinePrice({ ...line, priceMinor: 0 }, "ETB", "en", en), "Free");
});

test("the next free time says today, tomorrow or the date, in both time conventions", () => {
  const en = createTranslator("en");
  const now = new Date("2026-12-01T06:00:00Z"); // 09:00 in Addis Ababa
  const at = (iso: string) => item({ nextAvailableAt: iso });
  assert.equal(
    nextAvailableText(at("2026-12-01T13:00:00Z"), "en", en, now),
    "Next: today 4:00 PM (10:00 in the afternoon)",
  );
  assert.match(
    nextAvailableText(at("2026-12-02T06:00:00Z"), "en", en, now) ?? "",
    /^Next: tomorrow /,
  );
  assert.match(
    nextAvailableText(at("2026-12-05T06:00:00Z"), "en", en, now) ?? "",
    /^Next: .*5.*, /,
  );
  assert.equal(nextAvailableText(item(), "en", en, now), null);
});

test("links and slugs", () => {
  assert.equal(resultHref(item()), "/b/abeba/bole");
  assert.equal(slugOf("HAIR_SALON"), "hair-salon");
  assert.equal(slugOf("Addis Ababa"), "addis-ababa");
  assert.equal(slugOf("  Café & Bar "), "cafe-bar");
});

// --- map area -------------------------------------------------------------------------------------------------------

import {
  activeFilterChips,
  activeFilterCount,
  eventRefundLine,
  eventStartText,
  parseBox,
  patternText,
  parseFilters,
  toApiQuery,
  toPinsQuery,
  toRecord,
} from "../src/index.ts";

test("a map window is four sensible numbers, rounded", () => {
  assert.equal(parseBox("38.66682,8.94163,38.77706,9.13695"), "38.66682,8.94163,38.77706,9.13695");
  assert.equal(parseBox("38.1234567,8.1,38.9,9.1"), "38.12346,8.1,38.9,9.1");
  assert.equal(parseBox("38.9,8.1,38.1,9.1"), undefined); // west after east
  assert.equal(parseBox("38,8,39"), undefined);
  assert.equal(parseBox("a,b,c,d"), undefined);
  assert.equal(parseBox("38,8,39,95"), undefined); // past the pole
  assert.equal(parseBox(undefined), undefined);
});

test("the map window rides along in the filters, the API query and the pins query", () => {
  const filters = parseFilters({ q: "braids", bbox: "38.6,8.9,38.8,9.1" });
  assert.equal(filters.bbox, "38.6,8.9,38.8,9.1");
  assert.equal(toRecord(filters).bbox, "38.6,8.9,38.8,9.1");
  assert.equal(activeFilterCount(filters), 1);
  const api = toApiQuery(filters, { market: "ET", limit: 20 });
  assert.deepEqual([api.west, api.south, api.east, api.north], [38.6, 8.9, 38.8, 9.1]);
  const pins = toPinsQuery(filters, { market: "ET", window: "38.62,8.82,38.95,9.15" });
  assert.deepEqual([pins.west, pins.south, pins.east, pins.north], [38.6, 8.9, 38.8, 9.1]);
  assert.equal("limit" in pins || "cursor" in pins || "sort" in pins, false);
  // Without a window of its own the pins fall back to the given one (the whole city).
  const city = toPinsQuery({ q: "braids" }, { market: "ET", window: "38.62,8.82,38.95,9.15" });
  assert.deepEqual([city.west, city.south, city.east, city.north], [38.62, 8.82, 38.95, 9.15]);
  const en = createTranslator("en");
  assert.deepEqual(
    activeFilterChips(filters, "en", en).map((c) => c.label),
    ["“braids”", "Map area"],
  );
});

// --- past visits --------------------------------------------------------------------------------------------------

import { lastVisitText, pastVisits, type MyAppointment } from "../src/index.ts";

const visit = (
  over: Partial<MyAppointment> & { place?: MyAppointment["place"] },
): MyAppointment => ({
  id: "a",
  reference: "ABC123",
  status: "COMPLETED",
  start: "2026-11-01T07:00:00Z",
  end: "2026-11-01T08:00:00Z",
  timezone: "Africa/Addis_Ababa",
  items: [
    {
      variantId: "v",
      serviceName: "Box braids",
      staffName: "Hana",
      start: "2026-11-01T07:00:00Z",
      end: "2026-11-01T08:00:00Z",
      priceMinor: 1,
      currency: "ETB",
    },
  ],
  place: {
    locationId: "L1",
    businessName: "Abeba",
    businessSlug: "abeba",
    locationName: "Bole",
    locationSlug: "bole",
  },
  ...over,
});

test("book again lists each place of a completed visit once, newest first, with what they had last", () => {
  const list = pastVisits([
    visit({ id: "old", start: "2026-09-01T07:00:00Z" }),
    visit({ id: "new", start: "2026-11-01T07:00:00Z" }),
    visit({
      id: "other",
      start: "2026-10-01T07:00:00Z",
      place: { ...visit({}).place!, locationId: "L2", locationSlug: "piassa" },
    }),
    visit({ id: "cancelled", status: "CANCELLED", start: "2026-11-20T07:00:00Z" }),
    visit({ id: "upcoming", status: "CONFIRMED", start: "2026-12-01T07:00:00Z" }),
    visit({ id: "nowhere", place: undefined, start: "2026-11-10T07:00:00Z" }),
  ]);
  assert.deepEqual(
    list.map((v) => v.locationId),
    ["L1", "L2"],
  );
  assert.equal(list[0]!.at, "2026-11-01T07:00:00Z");
  assert.equal(list[0]!.lastService, "Box braids");
  assert.equal(list[0]!.lastVariantId, "v");
  assert.equal(
    pastVisits([visit({}), visit({ place: { ...visit({}).place!, locationId: "L3" } })], 1).length,
    1,
  );
  const en = createTranslator("en");
  assert.equal(lastVisitText(list[0]!, en), "Last: Box braids · with Hana");
  assert.equal(lastVisitText({ ...list[0]!, lastPerson: null }, en), "Last: Box braids");
});

test("a rating reads as the average and the count, and is left out when nobody has reviewed", () => {
  const en = createTranslator("en");
  assert.equal(ratingLine(4.5, 12, "en", en), "4.5 · 12 reviews");
  assert.equal(ratingLine(4, 1, "en", en), "4 · 1 review");
  assert.equal(ratingLine(undefined, 0, "en", en), null);
  assert.equal(ratingLine(5, 0, "en", en), null);
  assert.equal(ratingLine(4.5, 3, "am", createTranslator("am")), "4.5 · 3 ግምገማዎች");
});

test("a review says what the visit was, who did it and when, in the reader's calendar", () => {
  const en = createTranslator("en");
  const braids = { en: "Box braids", am: "ቦክስ ሹሩባ" };
  assert.equal(
    reviewedService({ serviceName: braids, staffName: "Hana" }, "en", en),
    "Box braids with Hana",
  );
  assert.equal(reviewedService({ serviceName: braids }, "am", createTranslator("am")), "ቦክስ ሹሩባ");
  assert.equal(reviewedService({}, "en", en), null);
  assert.match(visitedText("2026-11-26", "en", en), /^Visited .*2026 \(.*2019 E\.C\.\)$/);
  // The Ethiopian calendar for Amharic readers: 26 Nov 2026 is 16 Hidar 2019.
  assert.match(visitedText("2026-11-26", "am", createTranslator("am")), /ኅዳር|ሕዳር/);
  // Both calendars always: the second one in brackets, in the Gregorian calendar for Amharic readers.
  assert.match(visitedText("2026-11-26", "am", createTranslator("am")), /\(.*2026.*\)/);
});

test("the star distribution turns into shares of all reviews", () => {
  assert.deepEqual(
    ratingShares({ count: 4, distribution: [1, 0, 1, 0, 2] }),
    [0.25, 0, 0.25, 0, 0.5],
  );
  assert.deepEqual(ratingShares({ count: 0, distribution: [0, 0, 0, 0, 0] }), [0, 0, 0, 0, 0]);
});

test("quiet hours are one of three presets, off, or another range, and read in both time conventions", () => {
  const base = { remindersPush: true, remindersSms: true, remindersEmail: true, quietHours: true };
  assert.equal(
    quietChoice({ ...base, quietHours: false, quietFrom: "21:00", quietTo: "07:00" }),
    "off",
  );
  assert.equal(quietChoice({ ...base, quietFrom: "22:00", quietTo: "06:00" }), 1);
  assert.equal(quietChoice({ ...base, quietFrom: "23:00", quietTo: "05:00" }), "other");
  assert.equal(QUIET_PRESETS.length, 3);
  const en = createTranslator("en");
  const text = quietHoursText("21:00", "07:00", "en", en);
  assert.match(text.primary, /^9:00 PM to 7:00 AM$/);
  assert.match(text.secondary, /^3:00 in the evening to 1:00 in the morning$/);
});

test("a text message campaign counts its parts the way the server does", () => {
  assert.equal(smsSegments(""), 0);
  assert.equal(smsSegments("Half price braids."), 1);
  assert.equal(smsSegments("x".repeat(160)), 1);
  assert.equal(smsSegments("x".repeat(161)), 2);
  assert.equal(smsSegments("x".repeat(307)), 3);
  // Amharic (and anything outside plain Latin) takes more messages.
  assert.equal(smsSegments("ሰላም ".repeat(17)), 1);
  assert.equal(smsSegments("ሰላም ".repeat(18)), 2);
});

test("the events scope searches events, soonest first, and rides in the URL", () => {
  const places = parseFilters({ q: "jazz" });
  assert.equal(places.scope, undefined);
  assert.equal(toApiQuery(places, { market: "ET", limit: 20 }).kind, "LOCATION");
  assert.equal(toApiQuery(places, { market: "ET", limit: 20 }).sort, undefined);

  const events = parseFilters({ q: "jazz", scope: "events" });
  assert.equal(events.scope, "events");
  assert.equal(toRecord(events).scope, "events");
  const api = toApiQuery(events, { market: "ET", limit: 20 });
  assert.equal(api.kind, "EVENT");
  assert.equal(api.sort, "SOONEST");
  assert.equal(
    toApiQuery({ ...events, sort: "NEWEST" }, { market: "ET", limit: 20 }).sort,
    "NEWEST",
  );
  assert.equal(parseFilters({ scope: "nonsense" }).scope, undefined);
});

test("a result opens its own kind of page, and an event start reads in both calendars and clocks", () => {
  const base = { path: "/jazz-house/courtyard-jazz" } as Parameters<typeof resultHref>[0];
  assert.equal(resultHref({ ...base, kind: "EVENT" }), "/e/jazz-house/courtyard-jazz");
  assert.equal(resultHref({ ...base, kind: "LOCATION" }), "/b/jazz-house/courtyard-jazz");
  // 16:00 UTC is 19:00 in Addis Ababa.
  const en = eventStartText("2026-12-05T16:00:00Z", "Africa/Addis_Ababa", "en");
  assert.match(en, /December 5, 2026/);
  assert.match(en, /7:00 PM/);
  const am = eventStartText("2026-12-05T16:00:00Z", "Africa/Addis_Ababa", "am");
  assert.match(am, /\(7:00 PM\)/);
});

test("a pattern reads as a sentence in words", () => {
  const en = createTranslator("en");
  const am = createTranslator("am");
  const weekly = {
    frequency: "WEEKLY" as const,
    interval: 1,
    weekdays: ["TU", "TH"] as ("TU" | "TH")[],
    startsOn: "2027-01-05",
    timezone: "Africa/Addis_Ababa",
    startTime: "19:00:00",
    durationMinutes: 150,
  };
  assert.equal(patternText(weekly, "en", en), "Every week on Tuesday and Thursday");
  assert.match(
    patternText({ ...weekly, interval: 2 }, "en", en),
    /Every 2 weeks on Tuesday and Thursday/,
  );
  assert.match(patternText(weekly, "am", am), /^በየሳምንቱ ማክሰኞ/);
  assert.equal(patternText({ ...weekly, frequency: "DAILY", weekdays: [] }, "en", en), "Every day");
  assert.equal(
    patternText(
      { ...weekly, frequency: "MONTHLY", weekdays: [], startsOn: "2027-01-15" },
      "en",
      en,
    ),
    "Every month on day 15",
  );
  const slots = patternText(
    {
      ...weekly,
      frequency: "DAILY",
      weekdays: [],
      startTime: "10:00:00",
      closesAt: "18:00:00",
      slotMinutes: 30,
    },
    "en",
    en,
  );
  assert.match(slots, /Open 10:00 AM .* to 6:00 PM .*, in slots of 30 minutes/);
});

test("an inbox item leads to the page of what it is about", () => {
  const id = "0190a1b2-0000-7000-8000-000000000001";
  const orgId = "0190a1b2-0000-7000-8000-000000000002";
  assert.equal(inboxWebPath({ type: "APPOINTMENT", id }, "en"), `/en/account/bookings/${id}`);
  assert.equal(inboxWebPath({ type: "WAITLIST", id }, "am"), `/am/account/waitlist/${id}`);
  assert.equal(inboxWebPath({ type: "REVIEWS" }, "en"), "/en/account/reviews");
  assert.equal(
    inboxWebPath({ type: "BUSINESS_APPOINTMENT", id, orgId }, "en"),
    `/en/business/o/${orgId}/calendar`,
  );
  assert.equal(
    inboxWebPath({ type: "BUSINESS_APPOINTMENT", id, orgId, on: "2026-12-27" }, "en"),
    `/en/business/o/${orgId}/calendar?date=2026-12-27`,
  );
  assert.equal(
    inboxWebPath({ type: "BUSINESS_REVIEWS", orgId }, "en"),
    `/en/business/o/${orgId}/reviews`,
  );
  assert.equal(
    inboxWebPath({ type: "BUSINESS_EVENT_REVIEWS", orgId }, "en"),
    `/en/business/o/${orgId}/reviews?scope=events`,
  );
  assert.equal(
    inboxWebPath({ type: "BUSINESS_EVENT_REVIEWS", id, orgId }, "am"),
    `/am/business/o/${orgId}/reviews?scope=events&eventId=${id}`,
  );
  assert.equal(inboxWebPath({ type: "BUSINESS_EVENT_REVIEWS", id }, "en"), null);
  assert.equal(
    inboxWebPath({ type: "BUSINESS_VENDOR_LEAD", id, orgId }, "am"),
    `/am/business/o/${orgId}/vendors/requests/${id}`,
  );
  assert.equal(inboxWebPath({ type: "BUSINESS_VENDOR_LEAD", orgId }, "en"), null);
  assert.equal(inboxWebPath({ type: "APPOINTMENT" }, "en"), null);
  assert.equal(inboxWebPath(undefined, "en"), null);
  // The consumer app has the person's own pages only.
  assert.equal(inboxAppRoute({ type: "APPOINTMENT", id }), `/appointment/${id}`);
  assert.equal(inboxAppRoute({ type: "WAITLIST", id }), `/waitlist/${id}`);
  assert.equal(inboxAppRoute({ type: "REVIEWS" }), "/reviews");
  assert.equal(inboxAppRoute({ type: "BUSINESS_APPOINTMENT", id, orgId }), null);
  assert.equal(inboxAppRoute({ type: "VENDOR_REQUEST", id }), `/quote-request/${id}`);
  assert.equal(inboxAppRoute({ type: "VENDOR_BOOKING", id }), `/vendor-booking/${id}`);
  assert.equal(inboxAppRoute({ type: "VENDOR_BOOKING" }), null);
  // Tickets: the pass, the order and an offer, on the web and in the app.
  assert.equal(inboxWebPath({ type: "TICKET", id }, "am"), `/am/account/tickets/${id}`);
  assert.equal(inboxWebPath({ type: "EVENT_ORDER", id }, "en"), `/en/tickets/order/${id}`);
  assert.equal(inboxWebPath({ type: "TICKET_OFFER", id }, "en"), `/en/tickets/transfer/${id}`);
  assert.equal(inboxWebPath({ type: "EVENT_ORDER" }, "en"), null);
  // An event's waitlist and an event's page (its tickets went on sale).
  assert.equal(
    inboxWebPath({ type: "EVENT_WAITLIST", id }, "am"),
    `/am/account/event-waitlist/${id}`,
  );
  assert.equal(
    inboxWebPath({ type: "EVENT", id, organizerSlug: "arada", eventSlug: "jazz" }, "en"),
    "/en/e/arada/jazz",
  );
  assert.equal(inboxWebPath({ type: "EVENT", id }, "en"), null);
  assert.equal(inboxAppRoute({ type: "EVENT_WAITLIST", id }), `/event-waitlist/${id}`);
  assert.equal(
    inboxAppRoute({ type: "EVENT", id, organizerSlug: "arada", eventSlug: "jazz" }),
    "/e/arada/jazz",
  );
  // Event services: the request with its quotes, the booking.
  assert.equal(
    inboxWebPath({ type: "VENDOR_REQUEST", id }, "en"),
    `/en/account/quote-requests/${id}`,
  );
  assert.equal(
    inboxWebPath({ type: "VENDOR_BOOKING", id }, "am"),
    `/am/account/vendor-bookings/${id}`,
  );
  assert.equal(inboxWebPath({ type: "VENDOR_BOOKING" }, "en"), null);
  assert.equal(inboxAppRoute({ type: "TICKET", id }), `/ticket/${id}`);
  assert.equal(inboxAppRoute({ type: "EVENT_ORDER", id }), `/event-order/${id}`);
  assert.equal(inboxAppRoute({ type: "TICKET_OFFER", id }), `/ticket-offer/${id}`);
  assert.equal(inboxAppRoute({ type: "TICKET" }), null);
  // A type this version does not know has no link, rather than an error.
  assert.equal(inboxAppRoute({ type: "SOMETHING_NEW", id }), null);
  // The business app: the visit on its day, the quote request; the console for what it has no screen for.
  assert.deepEqual(
    inboxBusinessLink({ type: "BUSINESS_APPOINTMENT", id, orgId, on: "2026-12-27" }, "en"),
    {
      kind: "app",
      route: `/visit/${id}?date=2026-12-27`,
    },
  );
  assert.deepEqual(inboxBusinessLink({ type: "BUSINESS_APPOINTMENT", id, orgId }, "en"), {
    kind: "app",
    route: "/calendar",
  });
  assert.deepEqual(inboxBusinessLink({ type: "BUSINESS_VENDOR_LEAD", id, orgId }, "am"), {
    kind: "app",
    route: `/vendors/request/${id}`,
  });
  assert.deepEqual(inboxBusinessLink({ type: "BUSINESS_PAYOUTS", orgId }, "am"), {
    kind: "web",
    path: `/am/business/o/${orgId}/get-paid`,
  });
  // Reviews: the app's Reviews screen, on the business the notice is about; the events scope for an event review.
  assert.deepEqual(inboxBusinessLink({ type: "BUSINESS_REVIEWS", orgId }, "en"), {
    kind: "app",
    route: `/reviews?orgId=${orgId}`,
  });
  assert.deepEqual(inboxBusinessLink({ type: "BUSINESS_EVENT_REVIEWS", orgId }, "en"), {
    kind: "app",
    route: `/reviews?orgId=${orgId}&scope=events`,
  });
  assert.deepEqual(inboxBusinessLink({ type: "BUSINESS_EVENT_REVIEWS", id, orgId }, "am"), {
    kind: "app",
    route: `/reviews?orgId=${orgId}&scope=events&eventId=${id}`,
  });
  assert.equal(inboxBusinessLink({ type: "BUSINESS_REVIEWS" }, "en"), null);
  assert.equal(inboxBusinessLink({ type: "BUSINESS_EVENT_REVIEWS", id }, "en"), null);
  // The person's own booking is for the consumer app.
  assert.equal(inboxBusinessLink({ type: "APPOINTMENT", id }, "en"), null);
  assert.equal(inboxBusinessLink(undefined, "en"), null);
  assert.equal(inboxAppRoute(undefined), null);
});

test("an inbox time reads in both calendars and clocks, the reader's first", () => {
  // 2026-11-26 12:30 UTC is 15:30 in Addis Ababa.
  const at = "2026-11-26T12:30:00Z";
  const en = inboxTime(at, "en");
  assert.match(en.primary, /November 26 · 3:30 PM/);
  assert.ok(en.secondary.length > 0 && en.secondary !== en.primary);
  const am = inboxTime(at, "am");
  assert.notEqual(am.primary, en.primary);
  assert.match(am.secondary, /3:30/);
});

test("the refund line says the money can be asked back while a postponement's time is open", () => {
  const t = createTranslator("en");
  const now = Date.parse("2026-12-24T10:00:00Z");
  const zone = "Africa/Addis_Ababa";
  const none = { refundPolicy: "NO_REFUNDS" };
  assert.equal(eventRefundLine(none, undefined, zone, "en", t, now), "Tickets are not refunded.");
  const open = { refundWindowEndsAt: "2027-01-02T16:00:00Z" };
  const line = eventRefundLine(none, open, zone, "en", t, now);
  assert.match(line, /ask for your money back until/);
  assert.doesNotMatch(line, /not refunded/);
  // Another policy still adds what it says; a window that has passed is the policy alone.
  assert.match(
    eventRefundLine({ refundPolicy: "UNTIL_7_DAYS" }, open, zone, "en", t, now),
    /Refunds until 7 days/,
  );
  assert.equal(
    eventRefundLine(none, { refundWindowEndsAt: "2026-12-01T00:00:00Z" }, zone, "en", t, now),
    "Tickets are not refunded.",
  );
});

test("inboxBodyText leaves out the link a notice ends with", () => {
  assert.equal(
    inboxBodyText(
      "Habesha Braids: new booking KTXRGB (Hana). http://localhost:3000/am/business/o/1/calendar",
    ),
    "Habesha Braids: new booking KTXRGB (Hana).",
  );
  assert.equal(inboxBodyText("No link here."), "No link here.");
  assert.equal(inboxBodyText("See https://beavent.app/x now"), "See now");
});

test("review scopes follow what the business does", () => {
  assert.deepEqual(reviewScopes([]), ["places", "events"]);
  assert.deepEqual(reviewScopes(["APPOINTMENTS"]), ["places"]);
  assert.deepEqual(reviewScopes(["CLASSES", "VENDOR"]), ["places"]);
  assert.deepEqual(reviewScopes(["EVENTS"]), ["events"]);
  assert.deepEqual(reviewScopes(["APPOINTMENTS", "EVENTS"]), ["places", "events"]);
  // Nothing the console knows: the places, as before.
  assert.deepEqual(reviewScopes(["SOMETHING_NEW"]), ["places"]);
  assert.equal(reviewScopeOf("events", ["places", "events"]), "events");
  assert.equal(reviewScopeOf("events", ["places"]), "places");
  assert.equal(reviewScopeOf(undefined, ["events"]), "events");
  assert.equal(reviewScopeOf("junk", ["places", "events"]), "places");
});

test("the day an event review's author went reads in both calendars", () => {
  const day = attendedDates("2026-12-24", "en");
  assert.equal(day.primary, "December 24, 2026");
  assert.match(day.secondary, /2019/);
  assert.match(attendedDates("2026-12-24", "am").primary, /2019/);
});

test("an event review caption names the day in both calendars", () => {
  assert.match(
    attendedText("2026-12-24", "en", createTranslator("en")),
    /December 24, 2026 \(.*2019 E\.C\.\)/,
  );
  assert.equal(dualInline({ primary: "A", secondary: "B" }), "A (B)");
});
