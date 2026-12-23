/**
 * The vendor side of the event-vendor marketplace in the business app (docs/11-event-vendors.md): who sees the screens,
 * how a quote request, a booking and a month of availability are read. Pure: the answers of the API go in, words keys,
 * tones and a grid come out. The server enforces every right and computes every amount (the fee included) again.
 */
import {
  ETHIOPIAN_MONTHS,
  WEEKDAYS,
  gregorianToEthiopian,
  isoWeekday,
  gregorianToJdn,
  zoned,
  type CalendarLanguage,
  type DisplayPreferences,
} from "@beavent/calendar";

import type { MessageKey } from "@beavent/i18n";

import { isDoorOnly, orgCan, type AccessView, type MembershipView } from "./access.ts";

// --- Who sees the vendor screens ---------------------------------------------------------------------------------

/** What a member may do for the event-services business (docs/11 §7). */
export interface VendorRights {
  /** Profile, packages, closed days, capacity (`vendor.manage`). */
  manage: boolean;
  /** Inbox, quotes, bookings, recording the rest (`vendor.quotes`). */
  quotes: boolean;
  /** Cancelling a confirmed booking (`refunds.create`, plus a step-up code above the threshold). */
  cancel: boolean;
}

export interface VendorOrg {
  orgId: string;
  orgName: string;
  rights: VendorRights;
}

export const vendorRights = (member: MembershipView): VendorRights => ({
  manage: orgCan(member, "vendor.manage"),
  quotes: orgCan(member, "vendor.quotes"),
  cancel: orgCan(member, "refunds.create"),
});

/**
 * The businesses a person may work for as an event vendor: the `VENDOR` capability is on and they hold a vendor
 * permission. Door-only members (check-in, box office) never qualify, whatever the business offers.
 */
export function vendorOrgs(access: AccessView): VendorOrg[] {
  if (isDoorOnly(access)) return [];
  return access.memberships
    .filter((m) => m.capabilities.includes("VENDOR"))
    .map((m) => ({ orgId: m.orgId, orgName: m.orgName, rights: vendorRights(m) }))
    .filter((org) => org.rights.manage || org.rights.quotes);
}

/** "Event services" in More: only when at least one business qualifies. */
export const showsVendorEntry = (access: AccessView): boolean => vendorOrgs(access).length > 0;

export type VendorSection = "requests" | "bookings" | "availability" | "profile";

/** The rows of the event-services hub, by right: the inbox, bookings and availability need `vendor.quotes`; settings `vendor.manage`. */
export function vendorSections(rights: VendorRights): VendorSection[] {
  const sections: VendorSection[] = [];
  if (rights.quotes) sections.push("requests", "bookings", "availability");
  if (rights.manage) sections.push("profile");
  return sections;
}

// --- The inbox (V-08) --------------------------------------------------------------------------------------------

/** The inbox tabs, in the order of the Figma frame; they are the API's `state` values. */
export const LEAD_TABS = ["NEW", "QUOTED", "WON", "LOST"] as const;
export type LeadTab = (typeof LEAD_TABS)[number];

export const leadTabCount = (
  counts: { new: number; quoted: number; won: number; lost: number },
  tab: LeadTab,
): number => counts[tab.toLowerCase() as "new" | "quoted" | "won" | "lost"];

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The label of a request that waits for a quote: "reply today" when the customer's reply-by time falls in the next
 * 24 hours, "late" once it has passed; none for other requests and for a later reply-by.
 */
export function replyLabel(
  lead: { status: string; replyBy: string },
  now: number,
): "today" | "late" | null {
  if (lead.status !== "NEW") return null;
  const left = Date.parse(lead.replyBy) - now;
  if (Number.isNaN(left)) return null;
  if (left <= 0) return "late";
  return left <= DAY_MS ? "today" : null;
}

/** The status word and tone of a request in the lists (the tabs say it for the rest). */
export function leadStatus(lead: { status: string; lostReason?: string | undefined }): {
  key: MessageKey;
  tone: "neutral" | "success" | "warning" | "danger" | "info";
} {
  switch (lead.status) {
    case "NEW":
      return { key: "vendorConsole.lead.status.NEW", tone: "info" };
    case "QUOTED":
      return { key: "vendorConsole.lead.status.QUOTED", tone: "neutral" };
    case "WON":
      return { key: "vendorConsole.lead.status.WON", tone: "success" };
    case "DECLINED":
      return { key: "vendorConsole.lead.status.DECLINED", tone: "neutral" };
    default:
      return {
        key: lead.lostReason
          ? (`vendorConsole.lead.lost.${lead.lostReason}` as MessageKey)
          : "vendorConsole.lead.status.LOST",
        tone: "neutral",
      };
  }
}

/** When a request was made, for its row: minutes or hours ago, yesterday, or the day. */
export type Asked =
  | { kind: "minutes"; count: number }
  | { kind: "hours"; count: number }
  | { kind: "yesterday" }
  | { kind: "date"; iso: string };

export function askedWhen(createdAt: string, now: number, timeZone: string): Asked {
  const created = Date.parse(createdAt);
  const diff = Math.max(0, now - created);
  if (diff < 60 * 60 * 1000)
    return { kind: "minutes", count: Math.max(1, Math.floor(diff / 60000)) };
  // Within half a day it is "hours ago", even across midnight; beyond that it is yesterday or a date.
  if (diff < 12 * 60 * 60 * 1000)
    return { kind: "hours", count: Math.max(1, Math.floor(diff / (60 * 60 * 1000))) };
  const a = zoned(created, timeZone);
  const b = zoned(now, timeZone);
  const dayOf = (d: { year: number; month: number; day: number }) =>
    gregorianToJdn({ year: d.year, month: d.month, day: d.day });
  const days = dayOf(b) - dayOf(a);
  if (days <= 0) return { kind: "hours", count: Math.max(1, Math.floor(diff / (60 * 60 * 1000))) };
  if (days === 1) return { kind: "yesterday" };
  return { kind: "date", iso: toIso(a) };
}

const two = (n: number) => String(n).padStart(2, "0");
const toIso = (d: { year: number; month: number; day: number }) =>
  `${d.year}-${two(d.month)}-${two(d.day)}`;
export const parseIsoDate = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return { year: y!, month: m!, day: d! };
};

/** A date as "Sat 16 Jan" and "9 Tir" (short, for rows), the person's calendar first. */
export function shortDualDate(
  iso: string,
  display: DisplayPreferences,
): { primary: string; secondary: string } {
  const date = parseIsoDate(iso);
  const language = display.language;
  const weekday = WEEKDAYS[language][isoWeekday(gregorianToJdn(date)) - 1] ?? "";
  const shortWeekday = language === "am" ? weekday : weekday.slice(0, 3);
  const ethiopian = gregorianToEthiopian(date);
  let gregorianMonth: string;
  try {
    gregorianMonth = new Intl.DateTimeFormat(language, { month: "short", timeZone: "UTC" }).format(
      Date.UTC(date.year, date.month - 1, date.day),
    );
  } catch {
    gregorianMonth = String(date.month);
  }
  const gregorian = `${shortWeekday} ${date.day} ${gregorianMonth}`;
  const ethiopianText = `${shortWeekday} ${ethiopian.day} ${ETHIOPIAN_MONTHS[language][ethiopian.month - 1]}`;
  return display.calendar === "ETHIOPIAN"
    ? { primary: ethiopianText, secondary: gregorian }
    : { primary: gregorian, secondary: ethiopianText };
}

// --- A quote (V-09) ----------------------------------------------------------------------------------------------

export const VALID_DAYS = [3, 7, 14] as const;

export interface QuoteDraft {
  /** The chosen package, or null for a custom quote. */
  packageId: string | null;
  /** What the quote covers: the package's name, or the words for a custom quote. */
  description: string;
  pricing: "PER_GUEST" | "FIXED";
  /** The price as typed (Birr). */
  price: string;
  depositPercent: string;
  validDays: number;
  note: string;
}

export interface QuoteInputBody {
  packageId?: string;
  description: string;
  pricing: "PER_GUEST" | "FIXED";
  unitPriceMinor: number;
  quantity: number;
  depositPercent?: number;
  validDays: number;
  note?: string;
}

/** Birr as typed ("1,250.50") to minor units; 0 for an empty or unreadable field. */
export function birrToMinor(value: string): number {
  const n = Number(value.replace(/,/g, "").trim());
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0;
}

/** Whole percent as typed; null when it is not a whole number from 1 to 100. */
export function percentOf(value: string): number | null {
  const n = Number(value.trim());
  return Number.isInteger(n) && n >= 1 && n <= 100 ? n : null;
}

/**
 * The body of the preview and send calls, or null while the form is not complete. The quantity is the number of guests
 * for a price per guest, 1 for one price. Nothing is computed from it here: the preview says what it comes to.
 */
export function quoteBody(draft: QuoteDraft, guests: number): QuoteInputBody | null {
  const unitPriceMinor = birrToMinor(draft.price);
  const description = draft.description.trim();
  // An empty deposit field means the vendor's default (the server fills it in); a typed one must be a whole percent.
  const typed = draft.depositPercent.trim();
  const percent = typed === "" ? undefined : percentOf(typed);
  if (unitPriceMinor <= 0 || description.length === 0 || percent === null) return null;
  if (draft.pricing === "PER_GUEST" && guests < 1) return null;
  return {
    ...(draft.packageId ? { packageId: draft.packageId } : {}),
    description: description.slice(0, 200),
    pricing: draft.pricing,
    unitPriceMinor,
    quantity: draft.pricing === "PER_GUEST" ? guests : 1,
    ...(percent !== undefined ? { depositPercent: percent } : {}),
    validDays: draft.validDays,
    ...(draft.note.trim() ? { note: draft.note.trim().slice(0, 1000) } : {}),
  };
}

/** Whether the quote can still be sent for the request in this state. */
export const canQuote = (lead: { status: string }): boolean =>
  lead.status === "NEW" || lead.status === "QUOTED";

// --- Bookings ----------------------------------------------------------------------------------------------------

export interface BookingView {
  status: string;
  balance: { amountMinor: number };
  balanceSettled?: string | undefined;
  eventOn: string;
}

export function bookingStatus(b: BookingView): {
  key: MessageKey;
  tone: "neutral" | "success" | "warning" | "danger" | "info";
} {
  switch (b.status) {
    case "HELD":
      return { key: "vendorConsole.booking.status.HELD", tone: "warning" };
    case "CONFIRMED":
      return b.balanceSettled || b.balance.amountMinor === 0
        ? { key: "vendorConsole.booking.status.PAID", tone: "success" }
        : { key: "vendorConsole.booking.status.CONFIRMED", tone: "info" };
    case "COMPLETED":
      return { key: "vendorConsole.booking.status.COMPLETED", tone: "success" };
    case "CANCELLED":
      return { key: "vendorConsole.booking.status.CANCELLED", tone: "danger" };
    default:
      return { key: "vendorConsole.booking.status.EXPIRED", tone: "neutral" };
  }
}

/**
 * What a member may do with a booking: record the rest paid directly (confirmed, a rest left, not yet settled; needs
 * `vendor.quotes`) and cancel (held or confirmed, before the event day ends; needs `refunds.create`).
 * `today` is the local date (ISO) in the booking's zone.
 */
export function bookingActions(
  b: BookingView,
  rights: VendorRights,
  today: string,
): { recordRest: boolean; cancel: boolean } {
  return {
    recordRest:
      rights.quotes && b.status === "CONFIRMED" && b.balance.amountMinor > 0 && !b.balanceSettled,
    cancel:
      rights.cancel && (b.status === "HELD" || b.status === "CONFIRMED") && b.eventOn >= today,
  };
}

/** Today's local date (ISO) in a time zone. */
export const todayIn = (timeZone: string, now: number = Date.now()): string =>
  toIso(zoned(now, timeZone));

// --- Availability (V-10) -----------------------------------------------------------------------------------------

export type DayKind = "open" | "booked" | "full" | "closed";

export interface DayFact {
  date: string;
  booked: number;
  closed: boolean;
  full: boolean;
  note?: string | undefined;
}

export interface GridCell {
  date: string;
  day: number;
  kind: DayKind;
  booked: number;
  note?: string | undefined;
  today: boolean;
  past: boolean;
}

export const monthOf = (iso: string): string => iso.slice(0, 7);

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const index = y! * 12 + (m! - 1) + delta;
  return `${Math.floor(index / 12)}-${two((index % 12) + 1)}`;
}

/** What a day looks like: fully booked over booked over closed over open (a booking stands on a day closed later). */
export function dayKind(day: Pick<DayFact, "booked" | "closed" | "full"> | undefined): DayKind {
  if (!day) return "open";
  if (day.full) return "full";
  if (day.booked > 0) return "booked";
  if (day.closed) return "closed";
  return "open";
}

/** The month as weeks from Monday (null before the 1st and after the last day), ready to draw. */
export function monthGrid(
  month: string,
  days: readonly DayFact[],
  today: string,
): (GridCell | null)[][] {
  const [year, m] = month.split("-").map(Number) as [number, number];
  const length = new Date(Date.UTC(year, m, 0)).getUTCDate();
  const byDate = new Map(days.map((d) => [d.date, d]));
  const lead = isoWeekday(gregorianToJdn({ year, month: m, day: 1 })) - 1;
  const cells: (GridCell | null)[] = Array.from({ length: lead }, () => null);
  for (let day = 1; day <= length; day += 1) {
    const date = `${month}-${two(day)}`;
    const fact = byDate.get(date);
    cells.push({
      date,
      day,
      kind: dayKind(fact),
      booked: fact?.booked ?? 0,
      note: fact?.note,
      today: date === today,
      past: date < today,
    });
  }
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks: (GridCell | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

/**
 * The month's title in both calendars, the person's own first: "January 2027" and "Tir 2019" (the Ethiopian month
 * the 15th falls in, since a Gregorian month spans two).
 */
export function monthTitle(
  month: string,
  display: DisplayPreferences,
): { primary: string; secondary: string } {
  const [year, m] = month.split("-").map(Number) as [number, number];
  const language: CalendarLanguage = display.language;
  let gregorian: string;
  try {
    gregorian = new Intl.DateTimeFormat(language, {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(Date.UTC(year, m - 1, 15));
  } catch {
    gregorian = month;
  }
  const mid = gregorianToEthiopian({ year, month: m, day: 15 });
  const ethiopian = `${ETHIOPIAN_MONTHS[language][mid.month - 1]} ${mid.year}`;
  return display.calendar === "ETHIOPIAN"
    ? { primary: ethiopian, secondary: gregorian }
    : { primary: gregorian, secondary: ethiopian };
}

/** The single-letter weekday headings of the grid, Monday first. */
export const weekdayHeadings = (language: CalendarLanguage): string[] =>
  WEEKDAYS[language].map((w) => Array.from(w)[0] ?? "");
