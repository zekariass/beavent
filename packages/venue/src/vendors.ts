// Event services (docs/11-event-vendors.md): the rules the screens of the consumer app and the web share, as plain
// functions so they are tested without a phone or a browser. Amounts are integer minor units + currency (the API's Money); dates are the vendor's local
// day (`YYYY-MM-DD`) in the request's time zone; instants are UTC.
import type { Schemas } from "@beavent/api-client";
import {
  defaultDisplayPreferences,
  formatDualDate,
  gregorianToJdn,
  isoWeekday,
  type CalendarDate,
  type DualText,
} from "@beavent/calendar";
import type { Language, MessageKey, Translate } from "@beavent/i18n";
import { minorFromInput } from "@beavent/money";
import { calendarLanguage, price, slugOf, todayIn } from "./index.ts";

export type VendorCategory = Schemas["VendorCategory"];
export type VendorCard = Schemas["VendorCard"];
export type VendorDetail = Schemas["VendorDetail"];
export type VendorPackage = Schemas["VendorPackage"];
export type QuoteRequest = Schemas["QuoteRequest"];
export type QuoteRequestRow = Schemas["QuoteRequestRow"];
export type QuoteRequestVendor = Schemas["QuoteRequestVendor"];
export type Quote = Schemas["Quote"];
export type VendorBooking = Schemas["VendorBooking"];
export type Money = Schemas["Money"];
export type EventType = Schemas["EventType"];

/**
 * How many vendors one request goes to. The market's limit (`beavent.vendors.max-vendors-per-request`, 5 in Ethiopia) is
 * not in the API yet (recorded gap), so the form assumes the default and shows the server's answer when it is lower.
 */
export const MAX_VENDORS_PER_REQUEST = 5;

export const EVENT_TYPES: readonly EventType[] = [
  "WEDDING",
  "GRADUATION",
  "BIRTHDAY",
  "COMPANY",
  "OTHER",
];

// --- web addresses ---------------------------------------------------------------------------------------------------

/** `/en/event-services`, or a category's list `/en/event-services/photo-video` (the category's code as a slug). */
export const eventServicesPath = (language: Language, categoryCode?: string): string =>
  `/${language}/event-services${categoryCode ? `/${slugOf(categoryCode)}` : ""}`;

/** The last part of a vendor's address: its name for people and search engines, its id for the API (`yod-catering-<uuid>`). */
export const vendorSegment = (vendor: { slug: string; id: string }): string =>
  `${slugOf(vendor.slug) || "vendor"}-${vendor.id}`;

const UUID_TAIL = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/** The vendor id at the end of {@link vendorSegment}, or `null` when the address has none. */
export const vendorIdOf = (segment: string): string | null =>
  UUID_TAIL.exec(segment)?.[1]?.toLowerCase() ?? null;

/** A vendor's page, under the category it was found in. */
export const vendorPath = (
  language: Language,
  categoryCode: string,
  vendor: { slug: string; id: string },
): string => `${eventServicesPath(language, categoryCode)}/${vendorSegment(vendor)}`;

/** The request form for a vendor: `?date` and `?guests` carry what the list already asked. */
export function askPath(
  language: Language,
  categoryCode: string,
  vendor: { slug: string; id: string },
  carry: { date?: string; guests?: number | string; area?: string } = {},
): string {
  const query = new URLSearchParams();
  if (carry.date) query.set("date", carry.date);
  if (carry.guests) query.set("guests", String(carry.guests));
  if (carry.area) query.set("area", carry.area);
  const text = query.toString();
  return `${vendorPath(language, categoryCode, vendor)}/ask${text ? `?${text}` : ""}`;
}

/** The person's quote requests, or one of them (its quotes to compare). */
export const quoteRequestsPath = (language: Language, requestId?: string): string =>
  `/${language}/account/quote-requests${requestId ? `/${requestId}` : ""}`;

/** The person's vendor bookings, one booking, or the page the payment provider sends the person back to. */
export const vendorBookingPath = (
  language: Language,
  bookingId: string,
  page?: "payment",
): string => `/${language}/account/vendor-bookings/${bookingId}${page ? `/${page}` : ""}`;

// --- dates ---------------------------------------------------------------------------------------------------------

/** `2027-01-16` as a calendar date. */
export function parseDay(day: string): CalendarDate {
  const [year = 0, month = 0, date = 0] = day.split("-").map(Number);
  return { year, month, day: date };
}

/** A vendor-local day in both calendars, the reader's first (DD7): `{ primary: "Saturday, January 16, 2027", … }`. */
export function dualDay(
  day: string,
  language: Language,
  options: { weekday?: boolean; year?: boolean } = { weekday: true },
): DualText {
  return formatDualDate(
    parseDay(day),
    defaultDisplayPreferences(calendarLanguage(language)),
    options,
  );
}

/** "January 16, 2027 · Tir 8, 2019": both calendars on one line, for a field or a receipt. */
export function dualDayLine(day: string, language: Language): string {
  const { primary, secondary } = dualDay(day, language, { weekday: false, year: true });
  return `${primary} · ${secondary}`;
}

/** "January 16 · Tir 8": both calendars, no weekday or year, for a row that must stay on one or two lines. */
export function dualDayShort(day: string, language: Language): string {
  const { primary, secondary } = dualDay(day, language, { weekday: false, year: false });
  return `${primary} · ${secondary}`;
}

/** "Fri, January 15 (ዓርብ, ጥር 7)": both calendars in a row's caption, the reader's first, weekday, no year. */
export function dualDayInline(day: string, language: Language): string {
  const { primary, secondary } = dualDay(day, language, { weekday: true, year: false });
  return `${primary} (${secondary})`;
}

/** A short day for a chip or a count ("January 16", "ጥር 7"): the reader's calendar, no weekday, no year. */
export const chipDay = (day: string, language: Language): string =>
  dualDay(day, language, { weekday: false, year: false }).primary;

/** The reader's calendar only, no year ("Friday, January 15"): inside a sentence. */
export const shortDay = (day: string, language: Language): string =>
  dualDay(day, language, { weekday: true, year: false }).primary;

const pad2 = (n: number) => String(n).padStart(2, "0");

/** `YYYY-MM-DD` of a calendar date. */
export const dayString = ({ year, month, day }: CalendarDate): string =>
  `${year}-${pad2(month)}-${pad2(day)}`;

/** The month `by` months after (or before) `year`-`month`, with the year rolled over. */
export function addMonths(
  year: number,
  month: number,
  by: number,
): { year: number; month: number } {
  const index = year * 12 + (month - 1) + by;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

/** The weeks of a Gregorian month, Monday first, as `YYYY-MM-DD` with `null` for the days of the neighbouring months. */
export function monthGrid(year: number, month: number): (string | null)[][] {
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const lead = isoWeekday(gregorianToJdn({ year, month, day: 1 })) - 1;
  const cells: (string | null)[] = [
    ...Array<null>(lead).fill(null),
    ...Array.from({ length: days }, (_, i) => dayString({ year, month, day: i + 1 })),
  ];
  while (cells.length % 7 !== 0) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, w) => cells.slice(w * 7, w * 7 + 7));
}

/** Whether an instant lies in the past, `now` in milliseconds. */
export const isPast = (instant: string, now: number): boolean => Date.parse(instant) <= now;

// --- money ---------------------------------------------------------------------------------------------------------

/** All-in price text without `.00` in lists: `Br 97,500`. */
export const money = (value: Money, language: Language): string =>
  price(value.amountMinor, value.currency, language);

/** "From Br 650 a guest" or "From Br 9,500". */
export function fromPriceText(
  from: Money | undefined,
  pricing: Schemas["Pricing"] | undefined,
  language: Language,
  t: Translate,
): string | null {
  if (!from) return null;
  return t(pricing === "FIXED" ? "eventServices.fromFixed" : "eventServices.fromPerGuest", {
    price: money(from, language),
  });
}

/** "Br 650 a guest" for a per-guest package, "Br 9,500" for a fixed one. */
export function packagePriceText(pkg: VendorPackage, language: Language, t: Translate): string {
  return pkg.pricing === "PER_GUEST"
    ? t("eventServices.perGuest", { price: money(pkg.price, language) })
    : money(pkg.price, language);
}

/** The guests a package takes: "For up to 100 guests", "50 to 1,000 guests". */
export function packageGuestsText(
  pkg: Pick<VendorPackage, "minGuests" | "maxGuests">,
  t: Translate,
): string | null {
  const { minGuests: min, maxGuests: max } = pkg;
  if (min && max) return t("eventServices.pkg.range", { min, max });
  if (max) return t("eventServices.pkg.upTo", { max });
  if (min) return t("eventServices.pkg.from", { min });
  return null;
}

/**
 * The budget a person typed ("100,000") in whole units of the currency, as minor units; `undefined` for an empty field,
 * `null` for something that is not an amount.
 */
export function budgetMinor(text: string, currency = "ETB"): number | undefined | null {
  if (text.trim() === "") return undefined;
  const minor = minorFromInput(text, currency);
  return minor !== null && minor > 0 ? minor : null;
}

/** One line of a quote's money: a label and what it comes to. */
export interface MoneyLine {
  key: "item" | "total" | "deposit" | "rest";
  label: string;
  value: string;
  strong?: boolean;
}

/**
 * The lines of a quote (V-06): the item ("Wedding feast, 150 × Br 650" for a per-guest price, the description alone for
 * a fixed one) with what it comes to, the deposit now, and the rest with the day it is due. A deposit of 100 percent has
 * no rest line. All amounts are all in.
 */
export function quoteLines(quote: Quote, language: Language, t: Translate): MoneyLine[] {
  const lines: MoneyLine[] = [
    {
      key: "item",
      label:
        quote.pricing === "PER_GUEST"
          ? `${quote.description}, ${quote.quantity} × ${money(quote.unitPrice, language)}`
          : quote.description,
      value: money(quote.total, language),
      strong: true,
    },
    {
      key: "deposit",
      label: t("eventServices.compare.deposit"),
      value: money(quote.deposit, language),
      strong: true,
    },
  ];
  if (quote.balance.amountMinor > 0) {
    lines.push({
      key: "rest",
      label: t("eventServices.compare.rest", { date: shortDay(quote.balanceDueOn, language) }),
      value: money(quote.balance, language),
      strong: true,
    });
  }
  return lines;
}

// --- cancellation ---------------------------------------------------------------------------------------------------

/**
 * Whether cancelling now still gives the deposit back: until the end of the free-cancellation day in the vendor's time
 * zone (docs/11 §4). `today` is the vendor-local day of `now`.
 */
export function isFreeCancelOpen(freeCancelOn: string, timeZone: string, now: number): boolean {
  return todayIn(timeZone, new Date(now)) <= freeCancelOn;
}

/** The sentence under a quote (V-06): "Cancel by Sat 2 Jan to get the deposit back. Later, the deposit is kept." */
export function cancellationSentence(
  freeCancelOn: string,
  timeZone: string,
  now: number,
  language: Language,
  t: Translate,
): string {
  return isFreeCancelOpen(freeCancelOn, timeZone, now)
    ? t("eventServices.compare.cancelFree", { date: shortDay(freeCancelOn, language) })
    : t("eventServices.compare.cancelPassed");
}

export type CancelOutcome =
  | { kind: "nothingPaid" }
  | { kind: "all"; refundMinor: number }
  | { kind: "deposit-kept"; refundMinor: number; keptMinor: number };

/**
 * What cancelling a booking now does with the money the person paid through Beavent (docs/11 §4): on or before the free
 * day everything goes back; after it the vendor keeps the deposit and only what was paid on top of it (a rest paid
 * online) goes back. A booking still being paid has nothing to return.
 */
export function cancelOutcome(
  booking: Pick<VendorBooking, "paid" | "deposit" | "freeCancelOn" | "timezone">,
  now: number,
): CancelOutcome {
  const paid = booking.paid.amountMinor;
  if (paid <= 0) return { kind: "nothingPaid" };
  if (isFreeCancelOpen(booking.freeCancelOn, booking.timezone, now)) {
    return { kind: "all", refundMinor: paid };
  }
  const kept = Math.min(paid, booking.deposit.amountMinor);
  return { kind: "deposit-kept", refundMinor: paid - kept, keptMinor: kept };
}

/** The sentence of the cancel sheet for an outcome (what comes back, what is kept and since when). */
export function cancelOutcomeSentence(
  outcome: CancelOutcome,
  booking: Pick<VendorBooking, "paid" | "deposit" | "freeCancelOn">,
  language: Language,
  t: Translate,
): string {
  const currency = booking.paid.currency;
  const amount = (minor: number) => price(minor, currency, language);
  switch (outcome.kind) {
    case "nothingPaid":
      return t("eventServices.booking.cancel.nothing");
    case "all":
      return t("eventServices.booking.cancel.all", { amount: amount(outcome.refundMinor) });
    case "deposit-kept": {
      const date = shortDay(booking.freeCancelOn, language);
      return outcome.refundMinor > 0
        ? t("eventServices.booking.cancel.partial", {
            date,
            deposit: amount(outcome.keptMinor),
            amount: amount(outcome.refundMinor),
          })
        : t("eventServices.booking.cancel.none", { date, deposit: amount(outcome.keptMinor) });
    }
  }
}

/** A booking the customer can still cancel: being paid, or confirmed and the event day not over. */
export function canCancel(
  booking: Pick<VendorBooking, "status" | "eventOn" | "timezone">,
  now: number,
): boolean {
  if (booking.status === "HELD") return true;
  return (
    booking.status === "CONFIRMED" && todayIn(booking.timezone, new Date(now)) <= booking.eventOn
  );
}

/** Whether a booking belongs to "Upcoming": being paid, or confirmed and the event day not over. */
export function isUpcomingBooking(
  booking: Pick<VendorBooking, "status" | "eventOn" | "timezone">,
  now: number,
): boolean {
  return (
    (booking.status === "HELD" || booking.status === "CONFIRMED") &&
    booking.eventOn >= todayIn(booking.timezone, new Date(now))
  );
}

/** What is left to pay: nothing once the rest is settled, else the total less what was paid through Beavent. */
export function stillToPayMinor(
  booking: Pick<VendorBooking, "total" | "paid" | "balanceSettled" | "status">,
): number {
  if (booking.status === "CANCELLED" || booking.status === "EXPIRED" || booking.balanceSettled)
    return 0;
  return Math.max(0, booking.total.amountMinor - booking.paid.amountMinor);
}

/**
 * The line under the booking's money about the rest: how it was paid, or that it is not due because the booking was
 * cancelled (docs/11 §4: a cancelled booking's rest is not due and carries no fee). A rest paid to the vendor directly
 * stays said as paid, since Beavent did not handle it; one paid online went back with the refund. `null`: nothing to say.
 */
export function restStatusKey(
  booking: Pick<VendorBooking, "status" | "balance" | "balanceSettled">,
): MessageKey | null {
  if (
    booking.status === "CANCELLED" &&
    booking.balance.amountMinor > 0 &&
    booking.balanceSettled !== "DIRECT"
  )
    return "eventServices.booking.restCancelled";
  switch (booking.balanceSettled) {
    case "ONLINE":
      return "eventServices.booking.restPaid";
    case "DIRECT":
      return "eventServices.booking.restDirect";
    case "PRESUMED":
      return "eventServices.booking.restPresumed";
    default:
      return null;
  }
}

/** The rest can be paid online by a link: the booking is confirmed and something is left. */
export const canPayRest = (booking: VendorBooking): boolean =>
  booking.status === "CONFIRMED" && stillToPayMinor(booking) > 0;

/** The sentence about a refund that was started (booking page). */
export function refundSentence(
  refund: Schemas["VendorRefund"] | undefined,
  language: Language,
  t: Translate,
): string | null {
  if (!refund) return null;
  return t(`eventServices.booking.refund.${refund.state}` as MessageKey, {
    amount: money(refund.amount, language),
  });
}

// --- the answers to a request ---------------------------------------------------------------------------------------

/** How one vendor stands on a request, as the customer reads it. */
export type AnswerState =
  "new" | "waiting" | "declined" | "expired" | "choseOther" | "withdrawn" | "accepted";

/** Tone of the status label for each answer (colour is never the only signal: the label says it in words). */
export const ANSWER_TONE: Record<
  AnswerState,
  "success" | "warning" | "neutral" | "danger" | "info"
> = {
  new: "success",
  waiting: "warning",
  declined: "danger",
  expired: "neutral",
  choseOther: "neutral",
  withdrawn: "neutral",
  accepted: "success",
};

/** A quote that can be accepted now: sent, and not past its last day. */
export function isOpenQuote(quote: Quote | undefined, now: number): boolean {
  return quote !== undefined && quote.status === "SENT" && !isPast(quote.validUntil, now);
}

export function answerState(vendor: QuoteRequestVendor, now: number): AnswerState {
  const { quote } = vendor;
  if (vendor.status === "WON" || quote?.status === "ACCEPTED") return "accepted";
  if (vendor.status === "DECLINED") return "declined";
  if (vendor.status === "NEW") return "waiting";
  if (vendor.status === "LOST") {
    if (vendor.lostReason === "CHOSE_OTHER") return "choseOther";
    if (vendor.lostReason === "EXPIRED") return "expired";
    return "withdrawn";
  }
  // QUOTED
  if (isOpenQuote(quote, now)) return "new";
  if (quote?.status === "WITHDRAWN") return "declined";
  return "expired";
}

const ANSWER_ORDER: Record<AnswerState, number> = {
  accepted: 0,
  new: 1,
  waiting: 2,
  declined: 3,
  expired: 4,
  choseOther: 5,
  withdrawn: 6,
};

export interface AnswerRow {
  vendor: QuoteRequestVendor;
  state: AnswerState;
}

/** The vendors of a request as rows: quotes to accept first, cheapest first, then those still waiting, then the rest. */
export function answerRows(request: Pick<QuoteRequest, "vendors">, now: number): AnswerRow[] {
  return request.vendors
    .map((vendor) => ({ vendor, state: answerState(vendor, now) }))
    .sort(
      (a, b) =>
        ANSWER_ORDER[a.state] - ANSWER_ORDER[b.state] ||
        (a.vendor.quote?.total.amountMinor ?? 0) - (b.vendor.quote?.total.amountMinor ?? 0) ||
        a.vendor.vendorName.localeCompare(b.vendor.vendorName),
    );
}

export interface QuoteGroup {
  request: QuoteRequest;
  rows: AnswerRow[];
  /** Quotes that can be accepted now. */
  quotes: number;
}

/**
 * Quotes grouped by request (V-05): the requests that are still being decided (open, or a deposit being paid), newest
 * first, each with its answers. Requests that ended are not groups: they are listed as `earlier`.
 */
export function groupQuotes(
  requests: readonly QuoteRequest[],
  now: number,
): { groups: QuoteGroup[]; earlier: QuoteRequest[]; count: number } {
  const newest = (a: QuoteRequest, b: QuoteRequest) => b.createdAt.localeCompare(a.createdAt);
  const live = requests.filter((r) => r.status === "OPEN" || r.status === "ACCEPTING").sort(newest);
  const groups = live.map((request) => {
    const rows = answerRows(request, now);
    return { request, rows, quotes: rows.filter((r) => r.state === "new").length };
  });
  return {
    groups,
    earlier: requests.filter((r) => r.status !== "OPEN" && r.status !== "ACCEPTING").sort(newest),
    count: groups.reduce((sum, g) => sum + g.rows.length, 0),
  };
}

/** What a 409 on accepting a quote means, read from the request as it is now (the API's problem has no reason code yet). */
export type AcceptConflict = "expired" | "beingPaid" | "dayTaken";

export function acceptConflict(
  request: QuoteRequest | null,
  quoteId: string,
  now: number,
): AcceptConflict {
  if (!request) return "dayTaken";
  const quote = request.vendors.find((v) => v.quote?.id === quoteId)?.quote;
  if (quote && !isOpenQuote(quote, now)) return "expired";
  if (request.status === "ACCEPTING" || request.status === "BOOKED") return "beingPaid";
  return "dayTaken";
}

// --- the request form ------------------------------------------------------------------------------------------------

export interface AskForm {
  eventType: EventType;
  /** `YYYY-MM-DD` or empty. */
  eventOn: string;
  guests: string;
  place: string;
  budget: string;
  notes: string;
}

export type AskErrors = Partial<Record<"eventOn" | "guests" | "place" | "budget", MessageKey>>;

/** How far ahead an event can be asked for: about two years (the web form; vendors plan their calendars no further). */
export const MAX_YEARS_AHEAD = 2;

/** The last day an event can be asked for, `years` after `today` (`YYYY-MM-DD`; 29 February becomes 28 February). */
export function latestEventDay(today: string, years = MAX_YEARS_AHEAD): string {
  const { year, month, day } = parseDay(today);
  const last = new Date(Date.UTC(year + years, month, 0)).getUTCDate();
  return dayString({ year: year + years, month, day: Math.min(day, last) });
}

/**
 * What is wrong with the form, as the message to show under each field. `today` is the vendors' local day; with `maxDay`
 * (see {@link latestEventDay}) a day further ahead is refused too.
 */
export function askErrors(form: AskForm, today: string, maxDay?: string): AskErrors {
  const errors: AskErrors = {};
  if (!form.eventOn) errors.eventOn = "eventServices.ask.error.date";
  else if (form.eventOn < today) errors.eventOn = "eventServices.ask.error.datePast";
  else if (maxDay && form.eventOn > maxDay) errors.eventOn = "vendorsWeb.ask.error.dateFar";
  const guests = Number(form.guests.replace(/[,\s]/g, ""));
  if (!Number.isInteger(guests) || guests < 1 || guests > 100000) {
    errors.guests = "eventServices.ask.error.guests";
  }
  if (form.place.trim() === "") errors.place = "eventServices.ask.error.where";
  if (budgetMinor(form.budget) === null) errors.budget = "eventServices.ask.error.budget";
  return errors;
}

/** The body of `POST /v1/me/quote-requests` from a valid form. */
export function requestBody(
  form: AskForm,
  categoryCode: string,
  vendorIds: readonly string[],
  areaId?: string,
): Schemas["QuoteRequestInput"] {
  const budget = budgetMinor(form.budget);
  const notes = form.notes.trim();
  return {
    categoryCode,
    eventType: form.eventType,
    eventOn: form.eventOn,
    guests: Number(form.guests.replace(/[,\s]/g, "")),
    place: form.place.trim(),
    ...(areaId ? { areaId } : {}),
    ...(typeof budget === "number" ? { budgetMinor: budget } : {}),
    ...(notes ? { notes } : {}),
    vendorIds: [...vendorIds],
  };
}

// --- small helpers -----------------------------------------------------------------------------------------------------

/** Booking status in words and tone. */
export const BOOKING_TONE: Record<
  VendorBooking["status"],
  "success" | "warning" | "neutral" | "danger"
> = {
  HELD: "warning",
  CONFIRMED: "success",
  COMPLETED: "neutral",
  EXPIRED: "neutral",
  CANCELLED: "danger",
};
