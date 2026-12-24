import type { Language, MessageKey } from "@beavent/i18n";
import { pick, type SearchItem } from "@beavent/venue";

/** The event's text in the reader's language, else the one it was written in, else any. (Safe in client code.) */
export function eventText<T>(
  texts: Record<string, T> | undefined,
  language: string,
  source: string,
): T | undefined {
  if (!texts) return undefined;
  return texts[language] ?? texts[source] ?? Object.values(texts)[0];
}

const KNOWN_KINDS = ["SINGLE", "MULTI_DAY", "RECURRING", "TIMED_ENTRY", "CLASS_SERIES"];

/**
 * The message key of an event kind. The kind in an answer is an extensible value (new kinds can appear), so a kind this
 * app does not know is shown as a plain event instead of failing.
 */
export function eventKindKey(kind: string): MessageKey {
  return KNOWN_KINDS.includes(kind)
    ? (`portal.events.kind.${kind}` as MessageKey)
    : "portal.events.kind.other";
}

/** The title of a search row in the reader's language (an event's translations, like its page), else the source title. */
export const searchTitle = (item: SearchItem, language: Language): string =>
  pick(item.titleI18n, language) || item.title;
