import type { Schemas } from "@beavent/api-client";
import {
  defaultDisplayPreferences,
  formatEthiopianTime,
  formatStandardTime,
  toEthiopianTime,
  zoned,
  type DualText,
} from "@beavent/calendar";
import { createTranslator, type Language, type MessageKey } from "@beavent/i18n";
import { calendarLanguage, dualInline, price } from "@beavent/venue";
import { askedWhen, shortDualDate, todayIn, type Asked } from "@beavent/venue/vendors-console";
import { ZONE } from "../business/zone.ts";

type Money = Schemas["Money"];

/**
 * How the event-services pages of the console write amounts, days and times: money from `@beavent/money` through the
 * venue wording (no `.00` in lists), dates in both calendars with the reader's own first (DD7), and times on the 24-hour
 * clock of staff tools (with the Ethiopian reading under it for Amharic readers, doc 06 §2.1), in the console's zone.
 */
export function vendorFormat(language: Language) {
  const t = createTranslator(language);
  const display = defaultDisplayPreferences(calendarLanguage(language), ZONE);
  /** "Sat 16 Jan" and its Ethiopian twin. */
  const day = (iso: string): DualText => shortDualDate(iso, display);
  /** The 24-hour time of an instant; the Ethiopian reading is the secondary line for Amharic. */
  const time = (
    instant: string,
    zone: string = ZONE,
  ): { primary: string; secondary: string | null } => {
    const local = zoned(instant, zone);
    return {
      primary: formatStandardTime(local.hour, local.minute),
      secondary:
        language === "am"
          ? formatEthiopianTime(toEthiopianTime(local.hour, local.minute), "am")
          : null,
    };
  };
  return {
    t,
    language,
    money: (amount: Money): string => price(amount.amountMinor, amount.currency, language),
    minor: (amountMinor: number, currency: string): string =>
      price(amountMinor, currency, language),
    day,
    time,
    /** An instant as a day and a time in the zone it happened in: "Wed 23 Dec · 22:01" and the Ethiopian twin. */
    at: (instant: string, zone: string = ZONE): DualText => {
      const d = shortDualDate(todayIn(zone, Date.parse(instant)), display);
      const clock = time(instant, zone);
      return {
        primary: `${d.primary} \u00B7 ${clock.primary}`,
        secondary: clock.secondary ? `${d.secondary} \u00B7 ${clock.secondary}` : d.secondary,
      };
    },
    guests: (count: number): string => t("vendorConsole.guests", { count }),
    eventType: (type: string): string => t(`vendorConsole.eventType.${type}` as MessageKey),
    asked: (when: Asked): string =>
      when.kind === "minutes"
        ? t("vendorConsole.asked.minutes", { count: when.count })
        : when.kind === "hours"
          ? t("vendorConsole.asked.hours", { count: when.count })
          : when.kind === "yesterday"
            ? t("vendorConsole.asked.yesterday")
            : t("vendorConsole.asked.date", { date: dualInline(shortDualDate(when.iso, display)) }),
    askedAt: (createdAt: string, zone: string, now: number): Asked =>
      askedWhen(createdAt, now, zone),
    /** A localized name from the API (`{ en, am }`), in the reader's language. */
    named: (text: Record<string, string> | undefined, fallback = ""): string =>
      text?.[language] ?? text?.en ?? Object.values(text ?? {})[0] ?? fallback,
    perUnit: (pricing: "PER_GUEST" | "FIXED"): string =>
      t(pricing === "PER_GUEST" ? "vendorConsole.perGuest" : "vendorConsole.forEvent"),
  };
}

export type VendorFormat = ReturnType<typeof vendorFormat>;
