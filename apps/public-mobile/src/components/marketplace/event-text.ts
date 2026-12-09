import type { Language, MessageKey } from "@beavent/i18n";
import { eventStartText, pick, resultPrice, type SearchItem } from "@beavent/venue";

type Translate = (key: MessageKey, values?: Record<string, string | number>) => string;

/** The lines under an event's name in a card or row: when (both calendars and clocks), where, the price. */
export function eventLines(item: SearchItem, language: Language, t: Translate) {
  const when =
    item.nextStartsAt && item.timezone
      ? eventStartText(item.nextStartsAt, item.timezone, language)
      : null;
  const where = [
    item.online ? t("results.event.online") : "",
    item.landmark ?? "",
    pick(item.area, language),
  ]
    .filter(Boolean)
    .join(" · ");
  return { when, where, price: resultPrice(item, language, t) };
}
