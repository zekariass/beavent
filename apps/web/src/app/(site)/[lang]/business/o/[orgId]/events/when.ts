import {
  defaultDisplayPreferences,
  formatDualDate,
  formatStandardTime,
  zoned,
} from "@beavent/calendar";
import { calendarLanguage } from "@beavent/venue";

/** An instant for the partner console: the date in the reader's calendar and the 24-hour time in the event's zone. */
export function whenText(instant: string, timeZone: string, language: string): string {
  const date = formatDualDate(
    instant,
    defaultDisplayPreferences(calendarLanguage(language as "am" | "en"), timeZone),
    { weekday: true },
  ).primary;
  const local = zoned(instant, timeZone);
  return `${date} · ${formatStandardTime(local.hour, local.minute)}`;
}
