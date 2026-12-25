// How a venue page reads (docs/design/beavent/SERVICES_MARKETPLACE_DESIGN.md §2, S-04): prices, durations, opening
// hours and status, and the policy in plain sentences. Pure functions over the API's `Venue`, shared by the web page
// and the consumer app so both say the same thing.
import type { Schemas } from "@beavent/api-client";
import {
  defaultDisplayPreferences,
  formatDualDate,
  formatDualTime,
  formatClock,
  formatEthiopianTime,
  gregorianToJdn,
  isoWeekday,
  toEthiopianTime,
  zoned,
  type CalendarLanguage,
} from "@beavent/calendar";
import { formatDuration, LANGUAGE_NAMES, type Language, type Translate } from "@beavent/i18n";
import type { Filters } from "./filters.ts";
import { formatDisplay, money } from "@beavent/money";

export type Venue = Schemas["Venue"];
export type VenueService = Schemas["VenueService"];
export type VenueVariant = Schemas["VenueVariant"];

/** Text in the reader's language, then English, then whatever exists. */
export function pick(text: Record<string, string> | undefined, language: Language): string {
  if (!text) return "";
  return text[language] ?? text.en ?? Object.values(text)[0] ?? "";
}

export const price = (minor: number, currency: string, language: Language): string =>
  formatDisplay(money(minor, currency), language);

/** "Br 450", or "from Br 450" when prices differ or the price is "from". */
export function priceText(variants: VenueVariant[], language: Language, t: Translate): string {
  const first = variants[0]!;
  const lowest = Math.min(...variants.map((v) => v.priceMinMinor));
  const highest = Math.max(...variants.map((v) => v.priceMaxMinor));
  const text = price(lowest, first.currency, language);
  return lowest !== highest || variants.some((v) => v.priceType === "FROM")
    ? t("venue.from", { price: text })
    : text;
}

/** "45 min", or "3 h 30 min – 5 h" across variants. */
export function durationText(variants: VenueVariant[], t: Translate): string {
  const minutes = variants.map((v) => v.durationMinutes);
  const low = Math.min(...minutes);
  const high = Math.max(...minutes);
  return low === high
    ? formatDuration(low, t)
    : `${formatDuration(low, t)} – ${formatDuration(high, t)}`;
}

export const calendarLanguage = (language: Language): CalendarLanguage =>
  language === "am" || language === "om" ? language : "en";

/** A clock time in both conventions, the reader's first (DD7): `{ primary: "ጠዋት 3:00", secondary: "9:00 AM" }`. */
export function dualClock(
  hhmm: string,
  language: Language,
): { primary: string; secondary: string } {
  const [h = 0, m = 0] = hhmm.split(":").map(Number);
  const lang = calendarLanguage(language);
  const ethiopian = formatEthiopianTime(toEthiopianTime(h, m), lang);
  const standard = formatClock(h, m, lang);
  return defaultDisplayPreferences(lang).timeConvention === "ETHIOPIAN"
    ? { primary: ethiopian, secondary: standard }
    : { primary: standard, secondary: ethiopian };
}

export interface DayHours {
  isoWeekday: number;
  ranges: { opens: string; closes: string }[];
}

/** Opening hours per weekday (split shifts as several ranges), Monday first; missing days are closed. */
export function weekHours(venue: Venue): DayHours[] {
  return Array.from({ length: 7 }, (_, i) => ({
    isoWeekday: i + 1,
    ranges: venue.hours
      .filter((h) => h.isoWeekday === i + 1)
      .map((h) => ({ opens: h.opensAt.slice(0, 5), closes: h.closesAt.slice(0, 5) })),
  }));
}

export interface OpenStatus {
  open: boolean;
  /** "HH:mm" the current range ends, when open. */
  until?: string;
  /** ISO weekday (1 = Monday) of today in the venue's zone. */
  today: number;
}

/** Whether the venue is open at `now`, from its hours and announced closures (public holidays are not considered). */
export function openStatus(venue: Venue, now: Date): OpenStatus {
  const local = zoned(now, venue.timezone);
  const today = isoWeekday(gregorianToJdn(local));
  const minutes = local.hour * 60 + local.minute;
  const closedByClosure = venue.upcomingClosures.some(
    (c) =>
      (c.startsAt ? new Date(c.startsAt) <= now : true) &&
      (c.endsAt ? new Date(c.endsAt) > now : true),
  );
  if (!closedByClosure) {
    for (const h of venue.hours.filter((x) => x.isoWeekday === today)) {
      const [oh = 0, om = 0] = h.opensAt.split(":").map(Number);
      const [ch = 0, cm = 0] = h.closesAt.split(":").map(Number);
      if (minutes >= oh * 60 + om && minutes < ch * 60 + cm)
        return { open: true, until: h.closesAt.slice(0, 5), today };
    }
  }
  return { open: false, today };
}

/** Where "Directions" goes (OpenStreetMap; phones open their maps app), or `null` without a map pin. */
export const directionsUrl = (venue: Venue): string | null =>
  venue.latitude != null && venue.longitude != null
    ? `https://www.openstreetmap.org/?mlat=${venue.latitude}&mlon=${venue.longitude}#map=18/${venue.latitude}/${venue.longitude}`
    : null;

/** The booking rules as plain sentences, generic ("24 h before"); the booking flow turns them into exact times. */
export function policySentences(venue: Venue, language: Language, t: Translate): string[] {
  const p = venue.policy;
  const out: string[] = [];
  if (p.cancellationWindowMinutes > 0)
    out.push(t("venue.cancelFree", { duration: formatDuration(p.cancellationWindowMinutes, t) }));
  if (p.depositMode === "PERCENT" && p.depositPercent)
    out.push(t("venue.deposit.percent", { percent: p.depositPercent }));
  if (p.depositMode === "FIXED" && p.depositFixedMinor && p.currency)
    out.push(
      t("venue.deposit.fixed", { amount: price(p.depositFixedMinor, p.currency, language) }),
    );
  if (p.depositMode === "FULL") out.push(t("venue.deposit.full"));
  if (p.allowPayAtVenue && p.depositMode !== "FULL") out.push(t("venue.payAtVenue"));
  if (p.requiresApproval) out.push(t("venue.approval"));
  if (p.lateCancelFeePercent) out.push(t("venue.lateFee", { percent: p.lateCancelFeePercent }));
  if (p.noShowFeePercent) out.push(t("venue.noShowFee", { percent: p.noShowFeePercent }));
  return out;
}

/** Facts under the title: at-home visits, women only (when the whole menu is). At most two (S-04). */
export function venueFacts(venue: Venue, t: Translate): string[] {
  const services = venue.groups.flatMap((g) => g.services);
  const facts: string[] = [];
  if (venue.serviceMode !== "ON_PREMISES") facts.push(t("venue.atHome"));
  if (services.length > 0 && services.every((s) => s.audience === "WOMEN"))
    facts.push(t("venue.audience.women"));
  return facts.slice(0, 2);
}

/** Facts on a service row: audience and at-your-place. */
export function serviceFacts(service: VenueService, t: Translate): string[] {
  const out: string[] = [];
  if (service.audience === "WOMEN") out.push(t("venue.audience.women"));
  if (service.audience === "MEN") out.push(t("venue.audience.men"));
  if (service.audience === "CHILDREN") out.push(t("venue.audience.children"));
  if (service.deliveryModes.includes("AT_CUSTOMER")) out.push(t("venue.atYourPlace"));
  return out;
}

// --- days and times of a booking -------------------------------------------------------------------------------

/** Local date "YYYY-MM-DD" `days` after `date`. */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + days)).toISOString().slice(0, 10);
}

const isoDate = (z: { year: number; month: number; day: number }) =>
  `${z.year}-${String(z.month).padStart(2, "0")}-${String(z.day).padStart(2, "0")}`;

/** Today's local date in a zone. */
export const todayIn = (timeZone: string, now: Date = new Date()): string =>
  isoDate(zoned(now, timeZone));

/** The local date of an instant in a zone. */
export const localDateOf = (instant: string, timeZone: string): string =>
  isoDate(zoned(instant, timeZone));

/** Morning before 12:00, afternoon until 17:00, evening after (local time of the venue). */
export function partOfDay(instant: string, timeZone: string): "morning" | "afternoon" | "evening" {
  const h = zoned(instant, timeZone).hour;
  return h < 12 ? "morning" : h < 17 ? "afternoon" : "evening";
}

/**
 * The instant of a local date and time ("2026-12-01", "14:30") in a zone, e.g. what the front desk types. Uses the
 * zone's offset at that moment (correct across clock changes except inside a skipped hour).
 */
export function localToInstant(date: string, time: string, timeZone: string): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const [h, min] = time.split(":").map(Number) as [number, number];
  const guess = Date.UTC(y, m - 1, d, h, min);
  const seen = zoned(guess, timeZone);
  const asIfUtc = Date.UTC(seen.year, seen.month - 1, seen.day, seen.hour, seen.minute);
  return new Date(guess - (asIfUtc - guess)).toISOString();
}

/**
 * A waitlist entry's days and times of day in words ("Wednesday, November 25 (Wednesday, Hidar 16); Thursday, November 26 (Thursday, Hidar 17) ·
 * Morning, Evening"), each day in the reader's calendar and the other beside it (DD7).
 */
export function waitlistWhen(
  days: readonly string[],
  parts: readonly string[],
  language: Language,
  t: Translate,
): string {
  const lang = calendarLanguage(language);
  const prefs = defaultDisplayPreferences(lang);
  const sep = language === "am" ? "፣ " : ", ";
  const dayText = days
    .map((d) => {
      const [y, m, day] = d.split("-").map(Number) as [number, number, number];
      // Without the year: the days are all coming up, and the weekday carries the rest.
      return dualInline(
        formatDualDate({ year: y, month: m, day }, prefs, { weekday: true, year: false }),
      );
    })
    // "Friday, December 11; Saturday, December 12": each day has its own comma, so the days are told apart by a semicolon.
    .join(language === "am" ? "፣ " : "; ");
  const partText = parts
    .map((p) =>
      t(
        p === "MORNING"
          ? "booking.time.morning"
          : p === "AFTERNOON"
            ? "booking.time.afternoon"
            : "booking.time.evening",
      ),
    )
    .join(sep);
  return t("waitlist.when", { days: dayText, parts: partText });
}

// --- search results ----------------------------------------------------------------------------------------------
// How a place reads in a result row (S-02 VenueResultRow, S-01 VenueCard): the same on web and in the app.

export type SearchItem = Schemas["SearchItem"];
export type EventPattern = Schemas["EventPattern"];
export type SearchMenuLine = Schemas["SearchMenuLine"];
export type SearchPage = Schemas["SearchPage"];
export type SearchPin = Schemas["SearchPin"];
export type SearchPins = Schemas["SearchPins"];

/** "250 m" under a kilometre (rounded to 10 m), otherwise "1.2 km". */
export function distanceText(meters: number, language: Language, t: Translate): string {
  if (meters < 1000)
    return t("distance.meters", { value: Math.max(10, Math.round(meters / 10) * 10) });
  const km = new Intl.NumberFormat(language, { maximumFractionDigits: 1 }).format(meters / 1000);
  return t("distance.km", { value: km });
}

/** "Hair salon · Addis Ketema", then the distance when the search knew where the reader is. */
export function resultMeta(item: SearchItem, language: Language, t: Translate): string {
  return [
    pick(item.category, language),
    pick(item.area, language),
    item.distanceMeters === undefined ? "" : distanceText(item.distanceMeters, language, t),
  ]
    .filter(Boolean)
    .join(" · ");
}

/** "from Br 1,800", "Free", or nothing when the place has no price yet. */
export function resultPrice(item: SearchItem, language: Language, t: Translate): string | null {
  if (item.priceFromMinor === undefined || !item.currency) return null;
  if (item.priceFromMinor === 0) return t("venue.free");
  return t("venue.from", { price: price(item.priceFromMinor, item.currency, language) });
}

/** A service line in a result row: "Box braids" with its duration, and the price ("from Br 2,200" or "Br 1,800"). */
export function menuLinePrice(
  line: SearchMenuLine,
  currency: string,
  language: Language,
  t: Translate,
): string {
  if (line.priceType === "ON_CONSULTATION") return t("venue.onConsultation");
  if (line.priceMinor === 0) return t("venue.free");
  const text = price(line.priceMinor, currency, language);
  return line.priceType === "FROM" ? t("venue.from", { price: text }) : text;
}

/**
 * "Next: today ከሰዓት 4:00 (16:00)", in the place's own time zone and both time conventions (DD7). `null` when no bookable
 * time was found at the last refresh.
 */
export function nextAvailableText(
  item: SearchItem,
  language: Language,
  t: Translate,
  now: Date = new Date(),
): string | null {
  if (!item.nextAvailableAt || !item.timezone) return null;
  const local = zoned(item.nextAvailableAt, item.timezone);
  const hhmm = `${String(local.hour).padStart(2, "0")}:${String(local.minute).padStart(2, "0")}`;
  const clock = dualClock(hhmm, language);
  const time = `${clock.primary} (${clock.secondary})`;
  const day = localDateOf(item.nextAvailableAt, item.timezone);
  const today = todayIn(item.timezone, now);
  if (day === today) return t("results.next.today", { time });
  if (day === addDays(today, 1)) return t("results.next.tomorrow", { time });
  const date = formatDualDate(
    item.nextAvailableAt,
    { ...defaultDisplayPreferences(calendarLanguage(language)), timeZone: item.timezone },
    { year: false },
  );
  return t("results.next.date", { date: date.primary, time });
}

/** The page of a result: venue pages open at `/b/{business}/{location}`, event pages at `/e/{organizer}/{event}`. */
export const resultHref = (item: SearchItem): string =>
  `${item.kind === "EVENT" ? "/e" : "/b"}${item.path}`;

/**
 * How a recurring or timed-entry event repeats, in words: "Every week on Tuesday and Thursday",
 * "Open 10:00 AM (4:00 in the morning) to 6:00 PM (12:00 in the afternoon), in slots of 30 minutes".
 */
export function patternText(p: EventPattern, language: Language, t: Translate): string {
  if (p.slotMinutes !== undefined && p.closesAt) {
    const opens = dualClock(p.startTime.slice(0, 5), language);
    const closes = dualClock(p.closesAt.slice(0, 5), language);
    return t("event.pattern.slots", {
      opens: `${opens.primary} (${opens.secondary})`,
      closes: `${closes.primary} (${closes.secondary})`,
      minutes: p.slotMinutes,
    });
  }
  const interval = p.interval ?? 1;
  const one = interval === 1;
  if (p.frequency === "DAILY")
    return one ? t("event.pattern.daily1") : t("event.pattern.dailyN", { interval });
  if (p.frequency === "WEEKLY") {
    const days = new Intl.ListFormat(language === "am" ? "am" : "en", {
      type: "conjunction",
    }).format((p.weekdays ?? []).map((d) => t(`event.weekday.${d as "MO"}`)));
    return one
      ? t("event.pattern.weekly1", { days })
      : t("event.pattern.weeklyN", { interval, days });
  }
  const day = Number(p.startsOn.slice(8, 10));
  return one
    ? t("event.pattern.monthly1", { day })
    : t("event.pattern.monthlyN", { interval, day });
}

/**
 * When an event starts, for a result or its page: the date in both calendars and the time in both conventions,
 * in the event's own zone ("Saturday, December 5, 2026 · 7:00 PM (1:00 in the evening)").
 */
export function eventStartText(instant: string, timeZone: string, language: Language): string {
  const local = zoned(instant, timeZone);
  const hhmm = `${String(local.hour).padStart(2, "0")}:${String(local.minute).padStart(2, "0")}`;
  const clock = dualClock(hhmm, language);
  const date = formatDualDate(
    instant,
    { ...defaultDisplayPreferences(calendarLanguage(language)), timeZone },
    { weekday: true },
  );
  return `${date.primary} · ${clock.primary} (${clock.secondary})`;
}

/** The title of a search row in the reader's language (an event's translations, like its page), else the source title. */
export const searchTitle = (
  item: Pick<SearchItem, "title" | "titleI18n">,
  language: Language,
): string => pick(item.titleI18n, language) || item.title;

/**
 * The refund sentence of an event page ("Good to know", checkout terms). A moved date opens a time to ask for the money
 * back (`postponement.refundWindowEndsAt`); while it is open the page says so, and never "Tickets are not refunded".
 * The event's own policy follows when it still adds something. `now` is for tests.
 */
export function eventRefundLine(
  settings: { refundPolicy: string; refundPolicyText?: string | undefined },
  postponement: { refundWindowEndsAt?: string | undefined } | undefined,
  timeZone: string,
  language: Language,
  t: Translate,
  now: number = Date.now(),
): string {
  const policy =
    settings.refundPolicy === "CUSTOM"
      ? (settings.refundPolicyText ?? "")
      : t(`event.refund.${settings.refundPolicy}` as "event.refund.NO_REFUNDS");
  const ends = postponement?.refundWindowEndsAt;
  if (!ends || Date.parse(ends) <= now) return policy;
  const moved = t("event.refund.postponedOpen", {
    time: eventStartText(ends, timeZone, language),
  });
  return settings.refundPolicy === "NO_REFUNDS" || !policy ? moved : `${moved} ${policy}`;
}

/** URL-safe name of a category or city, for landing pages: "HAIR_SALON" → "hair-salon", "Addis Ababa" → "addis-ababa". */
export const slugOf = (text: string): string =>
  text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
export * from "./filters.ts";
export * from "./privacy.ts";

/** What is narrowing a search, as removable chips ("Under Br 1,000", "Open now", …); `remove` undoes that one filter. */
export function activeFilterChips(
  filters: Filters,
  language: Language,
  t: Translate,
): { key: string; label: string; remove: Partial<Filters> }[] {
  const chips: { key: string; label: string; remove: Partial<Filters> }[] = [];
  if (filters.q) chips.push({ key: "q", label: `“${filters.q}”`, remove: { q: undefined } });
  if (filters.date)
    chips.push({ key: "date", label: filters.date, remove: { date: undefined, part: undefined } });
  if (filters.maxPrice !== undefined)
    chips.push({
      key: "maxPrice",
      label: t("filter.price.under", { amount: price(filters.maxPrice, "ETB", language) }),
      remove: { maxPrice: undefined },
    });
  if (filters.minRating !== undefined)
    chips.push({
      key: "minRating",
      label: t("filter.rating.from", { rating: filters.minRating }),
      remove: { minRating: undefined },
    });
  if (filters.openNow)
    chips.push({ key: "openNow", label: t("filter.openNow"), remove: { openNow: undefined } });
  if (filters.atHome)
    chips.push({ key: "atHome", label: t("filter.atHome"), remove: { atHome: undefined } });
  if (filters.audience)
    chips.push({
      key: "audience",
      label: t(`filter.for.${filters.audience}`),
      remove: { audience: undefined },
    });
  if (filters.language)
    chips.push({
      key: "language",
      label: LANGUAGE_NAMES[filters.language as Language] ?? filters.language,
      remove: { language: undefined },
    });
  if (filters.area) chips.push({ key: "area", label: filters.area, remove: { area: undefined } });
  if (filters.bbox)
    chips.push({ key: "bbox", label: t("filter.mapArea"), remove: { bbox: undefined } });
  return chips;
}

// --- saved places, following and book again (plan 8.2) -------------------------------------------------------------

export type SavedEntry = Schemas["SavedEntry"];
export type Followed = Schemas["Followed"];
export type Brand = Schemas["Brand"];
export type MyAppointment = Schemas["MyAppointment"];

/** A place a person has been to and what they had there last, for the Book again shelf. */
export interface PastVisit {
  locationId: string;
  businessSlug: string;
  locationSlug: string;
  /** The service of the last visit, as the business named it. */
  lastService: string;
  /** Its variant, to look the name up in the reader's language. */
  lastVariantId: string | null;
  /** Who did it, when the booking named a person. */
  lastPerson: string | null;
  /** When it was. */
  at: string;
}

/**
 * The places of a person's completed visits, most recent first and each once, with what they had last (S-01 "Book
 * again"). Cancelled, missed and upcoming appointments do not count.
 */
export function pastVisits(appointments: MyAppointment[], limit = 8): PastVisit[] {
  const seen = new Set<string>();
  const out: PastVisit[] = [];
  for (const a of [...appointments].sort((x, y) => y.start.localeCompare(x.start))) {
    if (a.status !== "COMPLETED" || !a.place || seen.has(a.place.locationId)) continue;
    seen.add(a.place.locationId);
    const item = a.items[0];
    out.push({
      locationId: a.place.locationId,
      businessSlug: a.place.businessSlug,
      locationSlug: a.place.locationSlug,
      lastService: item?.serviceName ?? "",
      lastVariantId: item?.variantId ?? null,
      lastPerson: item?.staffName ?? null,
      at: a.start,
    });
    if (out.length >= limit) break;
  }
  return out;
}

/** "Last: Box braids · with Hana" (or without the person). */
export function lastVisitText(visit: PastVisit, t: Translate): string {
  return visit.lastPerson
    ? t("bookAgain.lastWith", { service: visit.lastService, person: visit.lastPerson })
    : t("bookAgain.last", { service: visit.lastService });
}

/** The parts of a customer's appointment that say what happens to the money. */
export type AppointmentMoney = Pick<Schemas["AppointmentDetail"], "status" | "refund"> & {
  payment?: { paidMinor: number; currency: string } | null;
  cancellation: Pick<
    Schemas["AppointmentDetail"]["cancellation"],
    "free" | "feeMinor" | "currency" | "refundMinor" | "keptMinor"
  >;
};

/**
 * The terms frozen in a booking as plain sentences with exact times (cancel and reschedule share them): the end of free
 * cancellation in both calendars, then the late fee. Empty when the business sets no window.
 */
export function termsSentences(
  terms: Pick<
    Schemas["BookingTerms"],
    "cancellationWindowMinutes" | "freeCancellationUntil" | "lateCancelFeePercent"
  >,
  timeZone: string,
  language: Language,
  t: Translate,
  now: Date = new Date(),
): string[] {
  if (terms.cancellationWindowMinutes <= 0) return [];
  // A time booked inside the window has no free cancellation left: say so, not "free until" a moment in the past.
  if (Date.parse(terms.freeCancellationUntil) <= now.getTime()) {
    const out = [t("booking.review.freeEnded")];
    if (terms.lateCancelFeePercent)
      out.push(t("booking.review.lateFeeNow", { percent: terms.lateCancelFeePercent }));
    return out;
  }
  const prefs = defaultDisplayPreferences(calendarLanguage(language), timeZone);
  const day = formatDualDate(terms.freeCancellationUntil, prefs, { weekday: true }).primary;
  const time = formatDualTime(terms.freeCancellationUntil, prefs).primary;
  const out = [t("booking.review.freeUntil", { time: `${day}, ${time}` })];
  if (terms.lateCancelFeePercent)
    out.push(t("booking.review.lateFee", { percent: terms.lateCancelFeePercent }));
  return out;
}

/** What cancelling now means for the money, in words, before the person confirms (S-13). */
export function cancelNotice(a: AppointmentMoney, language: Language, t: Translate): string {
  const c = a.cancellation;
  const currency = c.currency ?? a.payment?.currency ?? "ETB";
  if ((a.payment?.paidMinor ?? 0) > 0) {
    if (c.keptMinor === 0) {
      return t("appointment.cancelRefundAll", { amount: price(c.refundMinor, currency, language) });
    }
    return c.refundMinor === 0
      ? t("appointment.cancelKeepAll", { kept: price(c.keptMinor, currency, language) })
      : t("appointment.cancelRefundSome", {
          kept: price(c.keptMinor, currency, language),
          refund: price(c.refundMinor, currency, language),
        });
  }
  return c.free
    ? t("appointment.cancelFree")
    : t("appointment.cancelFee", { amount: price(c.feeMinor, currency, language) });
}

/** What became of the deposit of a booking that was cancelled, declined or missed; null when nothing was paid. */
export function refundNotice(a: AppointmentMoney, language: Language, t: Translate): string | null {
  if (!["CANCELLED", "DECLINED", "NO_SHOW"].includes(a.status)) return null;
  const paid = a.payment?.paidMinor ?? 0;
  if (paid <= 0) return null;
  const r = a.refund;
  if (!r) return t("appointment.refund.arranging");
  const amount = price(r.amountMinor, r.currency, language);
  if (r.state === "SENT") return t("appointment.refund.sent", { amount });
  if (r.state === "CREDITED") return t("appointment.refund.credited", { amount });
  if (r.state === "NONE") {
    return t("appointment.refund.none", { amount: price(paid, r.currency, language) });
  }
  return t("appointment.refund.onTheWay", { amount });
}

// --- reviews (plan 8.3) ----------------------------------------------------------------------------------------------

export type Review = Schemas["Review"];
export type ReviewSummary = Schemas["ReviewSummary"];
export type ReviewPage = Schemas["ReviewPage"];
export type PendingReview = Schemas["PendingReview"];
export type MyReview = Schemas["MyReview"];
export type MyReviews = Schemas["MyReviews"];
export type BusinessReview = Schemas["BusinessReview"];
export type BusinessReviewPage = Schemas["BusinessReviewPage"];
export type OrganizerEventReview = Schemas["OrganizerEventReview"];
export type OrganizerEventReviewPage = Schemas["OrganizerEventReviewPage"];

/** The two lists of reviews a business answers: those of its places (and event services) and those of its events. */
export type ReviewScope = "places" | "events";

/**
 * Which review lists a business has, from what it does (its capabilities; none known yet shows both): the reviews of its
 * places for anything that is not events only, the reviews of its events for an organizer. An organization that does
 * neither (no capability the console knows) still gets the places.
 */
export function reviewScopes(capabilities: readonly string[]): readonly ReviewScope[] {
  if (capabilities.length === 0) return ["places", "events"];
  const events = capabilities.includes("EVENTS");
  const places = capabilities.some((c) => c !== "EVENTS") || !events;
  return [...(places ? (["places"] as const) : []), ...(events ? (["events"] as const) : [])];
}

/** The scope a page opens on: the one asked for when the business has it, else the first it has. */
export function reviewScopeOf(
  asked: string | null | undefined,
  scopes: readonly ReviewScope[],
): ReviewScope {
  return scopes.find((s) => s === asked) ?? scopes[0] ?? "places";
}

/** The day an event review's author went, in both calendars (`attendedOn` is a local date, so no zone shift). */
export function attendedDates(
  attendedOn: string,
  language: Language,
): { primary: string; secondary: string } {
  const [year, month, day] = attendedOn.split("-").map(Number) as [number, number, number];
  return formatDualDate(
    { year, month, day },
    defaultDisplayPreferences(calendarLanguage(language)),
    { year: true },
  );
}

/** The star ratings people can give. */
export const STARS = [1, 2, 3, 4, 5] as const;

/** "4.5" with one decimal, "4" for a round number: how a place's average reads. */
export function ratingNumber(average: number, language: Language): string {
  return new Intl.NumberFormat(language, {
    maximumFractionDigits: 1,
    minimumFractionDigits: 0,
  }).format(average);
}

/** "4.5 · 12 reviews", or null when nobody has reviewed the place (an empty rating is not shown as 0). */
export function ratingLine(
  average: number | undefined,
  count: number,
  language: Language,
  t: Translate,
): string | null {
  if (average === undefined || count === 0) return null;
  return `${ratingNumber(average, language)} · ${t("reviews.count", { count })}`;
}

/** What a screen reader says for the average: "Rated 4.5 out of 5". */
export const ratingLabel = (average: number, language: Language, t: Translate): string =>
  t("reviews.rated", { rating: ratingNumber(average, language) });

/**
 * A date in both calendars inside a sentence, the reader's own first ("December 24, 2026 (Tahsas 15, 2019)"), so a
 * caption never shows one calendar only (DD7). Put it where the sentence has its `{date}`.
 */
export function dualInline(date: { primary: string; secondary: string }): string {
  return `${date.primary} (${date.secondary})`;
}

/** The day of a visit in both calendars ("Visited Nov 26, 2026 (Hidar 17, 2019)"); `visitedOn` is a local date, so no zone shift. */
export function visitedText(visitedOn: string, language: Language, t: Translate): string {
  const [year, month, day] = visitedOn.split("-").map(Number) as [number, number, number];
  const date = formatDualDate(
    { year, month, day },
    defaultDisplayPreferences(calendarLanguage(language)),
    { year: true },
  );
  return t("reviews.visited", { date: dualInline(date) });
}

/** The day an event review's author went, in both calendars, as the caption of an event review. */
export function attendedText(attendedOn: string, language: Language, t: Translate): string {
  return t("eventReviews.attended", { date: dualInline(attendedDates(attendedOn, language)) });
}

/** What the visit was, in the reader's language: "Box braids" or "Box braids with Hana"; null when nothing is named. */
export function reviewedService(
  review: { serviceName?: Record<string, string>; staffName?: string },
  language: Language,
  t: Translate,
): string | null {
  const service = pick(review.serviceName, language);
  if (!service) return null;
  return review.staffName
    ? t("reviews.serviceWith", { service, person: review.staffName })
    : t("reviews.service", { service });
}

/** Share of each star level, 0–1, from the star-1 end to the star-5 end (for the distribution bars). */
export function ratingShares(summary: ReviewSummary): number[] {
  return summary.distribution.map((n) => (summary.count === 0 ? 0 : n / summary.count));
}

// --- notification settings (plan 8.4) -----------------------------------------------------------------------------

export type NotificationSettings = Schemas["NotificationSettings"];

/** The quiet hours people can pick: late evening to morning, in three widths. */
export const QUIET_PRESETS = [
  { from: "21:00", to: "07:00" },
  { from: "22:00", to: "06:00" },
  { from: "20:00", to: "08:00" },
] as const;

/** Which preset the settings hold: its index, `"off"` when quiet hours are off, `"other"` for a range set elsewhere. */
export function quietChoice(settings: NotificationSettings): number | "off" | "other" {
  if (!settings.quietHours) return "off";
  const index = QUIET_PRESETS.findIndex(
    (p) => p.from === settings.quietFrom && p.to === settings.quietTo,
  );
  return index === -1 ? "other" : index;
}

/** "9:00 PM to 7:00 AM" in the reader's first convention, and the same in the other one (DD7). */
export function quietHoursText(
  from: string,
  to: string,
  language: Language,
  t: Translate,
): { primary: string; secondary: string } {
  const a = dualClock(from, language);
  const b = dualClock(to, language);
  return {
    primary: t("notifications.quiet.range", { from: a.primary, to: b.primary }),
    secondary: t("notifications.quiet.range", { from: a.secondary, to: b.secondary }),
  };
}

// --- in-app inbox (plan 8.4) ---------------------------------------------------------------------------------------

export type InboxItem = Schemas["InboxItem"];
export type InboxPage = Schemas["InboxPage"];
export type InboxTarget = Schemas["InboxTarget"];

/** Where an inbox item leads on the web (the path starts with the language), or `null` when it leads nowhere. */
export function inboxWebPath(target: InboxTarget | undefined, language: Language): string | null {
  if (!target) return null;
  const base = `/${language}`;
  switch (target.type) {
    case "APPOINTMENT":
      return target.id ? `${base}/account/bookings/${target.id}` : null;
    case "WAITLIST":
      return target.id ? `${base}/account/waitlist/${target.id}` : null;
    case "REVIEWS":
      return `${base}/account/reviews`;
    case "BUSINESS_APPOINTMENT":
      // The console's calendar opens on the booking's day when the item names it.
      return target.orgId
        ? `${base}/business/o/${target.orgId}/calendar${target.on ? `?date=${target.on}` : ""}`
        : null;
    case "BUSINESS_REVIEWS":
      return target.orgId ? `${base}/business/o/${target.orgId}/reviews` : null;
    // The reviews of the business's events, of one event when the notice names it (the console filters by it).
    case "BUSINESS_EVENT_REVIEWS":
      return target.orgId
        ? `${base}/business/o/${target.orgId}/reviews?scope=events${target.id ? `&eventId=${target.id}` : ""}`
        : null;
    case "BUSINESS_PAYOUTS":
      return target.orgId ? `${base}/business/o/${target.orgId}/get-paid` : null;
    // A quote request in an event-services business's inbox (`id` is the lead; its page links to the booking).
    case "BUSINESS_VENDOR_LEAD":
      return target.orgId && target.id
        ? `${base}/business/o/${target.orgId}/vendors/requests/${target.id}`
        : null;
    // Tickets: the pass, the order (several tickets, a cancelled or moved date), an offer (signed in, no code needed).
    case "TICKET":
      return target.id ? `${base}/account/tickets/${target.id}` : null;
    case "EVENT_ORDER":
      return target.id ? `${base}/tickets/order/${target.id}` : null;
    case "TICKET_OFFER":
      return target.id ? `${base}/tickets/transfer/${target.id}` : null;
    // An event's waitlist (an offer, or the organizer closed it) and an event's page (its tickets went on sale).
    case "EVENT_WAITLIST":
      return target.id ? `${base}/account/event-waitlist/${target.id}` : null;
    case "EVENT":
      return target.organizerSlug && target.eventSlug
        ? `${base}/e/${target.organizerSlug}/${target.eventSlug}`
        : null;
    // Event services: the request with its quotes, and the booking.
    case "VENDOR_REQUEST":
      return target.id ? `${base}/account/quote-requests/${target.id}` : null;
    case "VENDOR_BOOKING":
      return target.id ? `${base}/account/vendor-bookings/${target.id}` : null;
    default:
      return null;
  }
}

/** Where an inbox item leads in the consumer app, or `null` (business items are for the business app and the web). */
export function inboxAppRoute(target: InboxTarget | undefined): string | null {
  if (!target) return null;
  switch (target.type) {
    case "APPOINTMENT":
      return target.id ? `/appointment/${target.id}` : null;
    case "WAITLIST":
      return target.id ? `/waitlist/${target.id}` : null;
    case "REVIEWS":
      return "/reviews";
    // Event services: the request with its quotes, and the booking (an unknown type has no link).
    case "VENDOR_REQUEST":
      return target.id ? `/quote-request/${target.id}` : null;
    case "VENDOR_BOOKING":
      return target.id ? `/vendor-booking/${target.id}` : null;
    // Tickets: the pass, the order, the offer (the same screens a push opens).
    case "TICKET":
      return target.id ? `/ticket/${target.id}` : null;
    case "EVENT_ORDER":
      return target.id ? `/event-order/${target.id}` : null;
    case "TICKET_OFFER":
      return target.id ? `/ticket-offer/${target.id}` : null;
    case "EVENT_WAITLIST":
      return target.id ? `/event-waitlist/${target.id}` : null;
    case "EVENT":
      return target.organizerSlug && target.eventSlug
        ? `/e/${target.organizerSlug}/${target.eventSlug}`
        : null;
    default:
      return null;
  }
}

/** Where an inbox item leads in the business app: one of its screens, a page of the business console, or nowhere. */
export type InboxBusinessLink =
  { kind: "app"; route: string } | { kind: "web"; path: string } | null;

/**
 * Where an inbox item leads for the business app (the same screens a push opens): the visit (on its day), the quote
 * request, and, for what the app has no screen for, the page of the business console (the path starts with the
 * language). The person's own bookings and tickets, which belong to the consumer app, lead nowhere.
 */
export function inboxBusinessLink(
  target: InboxTarget | undefined,
  language: Language,
): InboxBusinessLink {
  if (!target) return null;
  switch (target.type) {
    case "BUSINESS_APPOINTMENT":
      if (!target.id) return null;
      return {
        kind: "app",
        route: target.on ? `/visit/${target.id}?date=${target.on}` : "/calendar",
      };
    case "BUSINESS_VENDOR_LEAD":
      return target.id ? { kind: "app", route: `/vendors/request/${target.id}` } : null;
    // Reviews of the places, and of the events (of one event when the notice names it): the app's Reviews screen.
    case "BUSINESS_REVIEWS":
      return target.orgId ? { kind: "app", route: `/reviews?orgId=${target.orgId}` } : null;
    case "BUSINESS_EVENT_REVIEWS":
      return target.orgId
        ? {
            kind: "app",
            route: `/reviews?orgId=${target.orgId}&scope=events${target.id ? `&eventId=${target.id}` : ""}`,
          }
        : null;
    case "BUSINESS_PAYOUTS":
      return target.orgId
        ? { kind: "web", path: `/${language}/business/o/${target.orgId}/get-paid` }
        : null;
    default:
      return null;
  }
}

/**
 * A notice's text as the SMS reads it ends with the link to the console. In a list the row
 * already opens that place, so the link is left out (and the text never shows a raw address).
 */
export function inboxBodyText(body: string): string {
  return body
    .replace(/\s*https?:\/\/\S+/g, "")
    .replace(/\s+([.,;:])/g, "$1")
    .trim();
}

/** When an item arrived, as "Nov 26 · 3:30 PM" in the reader's first convention and the same in the other (DD7). */
export function inboxTime(
  receivedAt: string,
  language: Language,
): { primary: string; secondary: string } {
  const prefs = defaultDisplayPreferences(calendarLanguage(language));
  const date = formatDualDate(receivedAt, prefs, { year: false });
  const time = formatDualTime(receivedAt, prefs);
  return {
    primary: `${date.primary} · ${time.primary}`,
    secondary: `${date.secondary} · ${time.secondary}`,
  };
}

// --- text message campaigns (plan 8.5) ----------------------------------------------------------------------------

export type Campaign = Schemas["Campaign"];
export type CampaignStats = Schemas["CampaignStats"];
export type TrackingLink = Schemas["TrackingLink"];
export type MarketingAudience = Schemas["Audience"];
export type AudienceCount = Schemas["AudienceCount"];
export type MessagePreview = Schemas["MessagePreview"];
export type ChannelStats = Schemas["ChannelStats"];
export type Automation = Schemas["Automation"];
/** A channel a message goes out on; unknown ones can appear later and are shown by name. */
export type MarketingChannel = string;

/** The channels a campaign can go out on today, in the order they are offered. */
export const MARKETING_CHANNELS = ["SMS", "EMAIL", "PUSH"] as const;

/** A push notification's longest text (the server refuses more). */
export const MAX_PUSH_TEXT = 240;

/** The audiences a campaign can address, in the order they are offered. */
export const MARKETING_AUDIENCES: MarketingAudience[] = [
  "FOLLOWERS",
  "CLIENTS",
  "PAST_CLIENTS",
  "LAPSED_CLIENTS",
];

/** The characters of a text that count against an SMS: the same count the server makes. */
export const smsLength = (text: string): number => [...text].length;

/** How many text messages a text takes: 160 characters in one for plain Latin text (153 each when longer), 70 (67) once any other script is in it. */
export function smsSegments(text: string): number {
  const n = smsLength(text);
  if (n === 0) return 0;
  const plain = [...text].every((c) => c.charCodeAt(0) < 128);
  return plain ? (n <= 160 ? 1 : Math.ceil(n / 153)) : n <= 70 ? 1 : Math.ceil(n / 67);
}
