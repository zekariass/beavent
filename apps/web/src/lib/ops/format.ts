import {
  defaultDisplayPreferences,
  formatDualDate,
  formatStandardTime,
  zoned,
  type CalendarLanguage,
} from "@beavent/calendar";
import { formatDuration, type Language, type Translate } from "@beavent/i18n";

/**
 * A moment for staff: the date in the reader's calendar first and the other calendar muted, then the 24-hour clock
 * (staff tools keep the 24-hour clock, doc 06 §2.1), in the market's time zone.
 */
export function stamp(
  value: string | Date,
  language: Language,
  timeZone = "Africa/Addis_Ababa",
): { date: string; other: string; time: string } {
  const preferences = {
    ...defaultDisplayPreferences(language as CalendarLanguage, timeZone),
    timeConvention: "STANDARD" as const,
  };
  const dual = formatDualDate(value, preferences);
  const local = zoned(value, timeZone);
  return {
    date: dual.primary,
    other: dual.secondary,
    time: formatStandardTime(local.hour, local.minute),
  };
}

/** "PT1H30M" or "P1D" as "1 h 30 min" / "1 ሰዓት 30 ደቂቃ"; anything else is shown as it came. */
export function isoDurationText(value: string, t: Translate): string {
  const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/.exec(value);
  if (!match || value === "P" || value === "PT") return value;
  const minutes = Number(match[1] ?? 0) * 1440 + Number(match[2] ?? 0) * 60 + Number(match[3] ?? 0);
  return formatDuration(minutes, t);
}
