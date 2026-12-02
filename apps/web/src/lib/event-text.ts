import type { MessageKey } from "@beavent/i18n";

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
