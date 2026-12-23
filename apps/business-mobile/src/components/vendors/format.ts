import { formatDualDate, type DualText } from "@beavent/calendar";
import type { Schemas } from "@beavent/api-client";
import type { MessageKey } from "@beavent/i18n";
import { useApp } from "@beavent/native";
import { price } from "@beavent/venue";

import { staffDualTime } from "@/lib/clock";
import { askedWhen, parseIsoDate, shortDualDate, type Asked } from "@/logic/vendors";

type Money = Schemas["Money"];

/**
 * How the vendor screens write amounts, days and times: money from `@beavent/money` through the venue wording (no `.00`
 * in lists), dates in both calendars with the person's own first (DD7), times on the 24-hour clock of staff tools (owner
 * decision Q7), and the event's own wording for guests and event types.
 */
export function useVendorFormat() {
  const { t, language, display } = useApp();
  return {
    money: (amount: Money) => price(amount.amountMinor, amount.currency, language),
    minor: (amountMinor: number, currency: string) => price(amountMinor, currency, language),
    /** "Sat 16 Jan" and "Sat 8 Tir": for rows. */
    shortDay: (iso: string): DualText => shortDualDate(iso, display),
    /** "Saturday, January 16, 2027" and its Ethiopian twin: for detail screens. */
    longDay: (iso: string): DualText =>
      formatDualDate(parseIsoDate(iso), display, { weekday: true }),
    /** An instant in the vendor's own zone: the day (both calendars) and the 24-hour time (both conventions). */
    instant: (iso: string, timeZone: string) => {
      const prefs = { ...display, timeZone };
      return { day: formatDualDate(iso, prefs, { weekday: true }), time: staffDualTime(iso, prefs) };
    },
    guests: (count: number) => t("vendorConsole.guests", { count }),
    eventType: (type: string) => t(`vendorConsole.eventType.${type}` as MessageKey),
    asked: (when: Asked): string =>
      when.kind === "minutes"
        ? t("vendorConsole.asked.minutes", { count: when.count })
        : when.kind === "hours"
          ? t("vendorConsole.asked.hours", { count: when.count })
          : when.kind === "yesterday"
            ? t("vendorConsole.asked.yesterday")
            : t("vendorConsole.asked.date", { date: shortDualDate(when.iso, display).primary }),
    askedAt: (createdAt: string, timeZone: string, now: number = Date.now()) =>
      askedWhen(createdAt, now, timeZone),
    /** A localized name from the API (`{ en, am }`), in the person's language. */
    named: (text: Record<string, string> | undefined, fallback = "") =>
      (text?.[language] ?? text?.en ?? Object.values(text ?? {})[0] ?? fallback) as string,
  };
}
