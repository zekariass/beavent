import type { Language, MessageKey } from "@beavent/i18n";
import { defaultDisplayPreferences, formatDualDate, formatDualTime } from "@beavent/calendar";
import { calendarLanguage, pick, resultPrice, type SearchItem } from "@beavent/venue";

type Translate = (key: MessageKey, values?: Record<string, string | number>) => string;

/** The lines under an event's name in a card or row: when (both calendars and clocks), where, the price. */
export function eventLines(item: SearchItem, language: Language, t: Translate) {
  // Cards say the day without the year and the clock in the preferred convention ("Sat, December 26 · 8:12 PM").
  let when: string | null = null;
  if (item.nextStartsAt && item.timezone) {
    const prefs = {
      ...defaultDisplayPreferences(calendarLanguage(language)),
      timeZone: item.timezone,
    };
    const date = formatDualDate(item.nextStartsAt, prefs, { weekday: true, year: false });
    when = `${date.primary} · ${formatDualTime(item.nextStartsAt, prefs).primary}`;
  }
  const where = [
    item.online ? t("results.event.online") : "",
    item.landmark ?? "",
    pick(item.area, language),
  ]
    .filter(Boolean)
    .join(" · ");
  return { when, where, price: resultPrice(item, language, t) };
}
