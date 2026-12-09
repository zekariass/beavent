import { parse, toPlainAmount, money } from "@beavent/money";
import { zoned } from "@beavent/calendar";
import type { SegmentRules } from "./actions";

/** The rule fields as typed: an empty one means that rule is not used. */
export interface Draft {
  name: string;
  lastVisitOlderThanDays: string;
  lastVisitWithinDays: string;
  visitsAtLeast: string;
  visitsAtMost: string;
  spend: string;
  upcoming: "" | "yes" | "no";
  tagsIn: string[];
  tagsNotIn: string[];
  createdAfter: string;
  createdBefore: string;
  languages: string[];
  agreedChannels: string[];
}

/** The two languages a client can prefer today, each in its own script. */
export const SEGMENT_LANGUAGES = [
  ["am", "አማርኛ"],
  ["en", "English"],
] as const;

const pad = (n: number) => String(n).padStart(2, "0");

/** "2026-12-01" is midnight at the start of that day in the business's time zone, as an instant. */
export function startOfDay(date: string, timeZone: string): string {
  const [y = 0, m = 1, d = 1] = date.split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d);
  const z = zoned(guess, timeZone);
  const shown = Date.UTC(z.year, z.month - 1, z.day, z.hour, z.minute);
  return new Date(guess - (shown - guess)).toISOString();
}

/** The calendar day an instant falls on in the business's time zone, for a date field. */
export function dayOf(instant: string, timeZone: string): string {
  const z = zoned(instant, timeZone);
  return `${z.year}-${pad(z.month)}-${pad(z.day)}`;
}

export function draftOf(
  name: string,
  rules: SegmentRules,
  currency: string,
  timeZone: string,
): Draft {
  const text = (n?: number) => (n === undefined || n === null ? "" : String(n));
  return {
    name,
    lastVisitOlderThanDays: text(rules.lastVisitOlderThanDays),
    lastVisitWithinDays: text(rules.lastVisitWithinDays),
    visitsAtLeast: text(rules.visitsAtLeast),
    visitsAtMost: text(rules.visitsAtMost),
    spend:
      rules.totalSpendAtLeastMinor === undefined || rules.totalSpendAtLeastMinor === null
        ? ""
        : toPlainAmount(money(rules.totalSpendAtLeastMinor, currency)),
    upcoming:
      rules.hasUpcomingBooking === undefined || rules.hasUpcomingBooking === null
        ? ""
        : rules.hasUpcomingBooking
          ? "yes"
          : "no",
    tagsIn: rules.tagsIn ?? [],
    tagsNotIn: rules.tagsNotIn ?? [],
    createdAfter: rules.createdAfter ? dayOf(rules.createdAfter, timeZone) : "",
    createdBefore: rules.createdBefore ? dayOf(rules.createdBefore, timeZone) : "",
    languages: rules.languages ?? [],
    agreedChannels: rules.agreedChannels ?? [],
  };
}

export const emptyDraft = (): Draft => draftOf("", {}, "ETB", "UTC");

/** The rules the API takes, or `null` when a number is not one; empty fields are left out. */
export function rulesOf(draft: Draft, currency: string, timeZone: string): SegmentRules | null {
  const rules: SegmentRules = {};
  const whole = (text: string): number | undefined | null => {
    if (text.trim() === "") return undefined;
    const n = Number(text);
    return Number.isInteger(n) && n >= 0 ? n : null;
  };
  const fields = [
    ["lastVisitOlderThanDays", draft.lastVisitOlderThanDays],
    ["lastVisitWithinDays", draft.lastVisitWithinDays],
    ["visitsAtLeast", draft.visitsAtLeast],
    ["visitsAtMost", draft.visitsAtMost],
  ] as const;
  for (const [key, text] of fields) {
    const n = whole(text);
    if (n === null) return null;
    if (n !== undefined) rules[key] = n;
  }
  if (draft.spend.trim() !== "") {
    try {
      rules.totalSpendAtLeastMinor = parse(draft.spend, currency).amountMinor;
    } catch {
      return null;
    }
  }
  if (draft.upcoming) rules.hasUpcomingBooking = draft.upcoming === "yes";
  if (draft.tagsIn.length) rules.tagsIn = draft.tagsIn;
  if (draft.tagsNotIn.length) rules.tagsNotIn = draft.tagsNotIn;
  if (draft.createdAfter) rules.createdAfter = startOfDay(draft.createdAfter, timeZone);
  if (draft.createdBefore) rules.createdBefore = startOfDay(draft.createdBefore, timeZone);
  if (draft.languages.length) rules.languages = draft.languages;
  if (draft.agreedChannels.length) rules.agreedChannels = draft.agreedChannels;
  return rules;
}

/** How many rules are set (the list shows it). */
export function ruleCount(rules: SegmentRules): number {
  return Object.values(rules).filter(
    (v) => v !== undefined && v !== null && !(Array.isArray(v) && v.length === 0),
  ).length;
}
