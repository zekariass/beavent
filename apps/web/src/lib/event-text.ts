/** The event's text in the reader's language, else the one it was written in, else any. (Safe in client code.) */
export function eventText<T>(
  texts: Record<string, T> | undefined,
  language: string,
  source: string,
): T | undefined {
  if (!texts) return undefined;
  return texts[language] ?? texts[source] ?? Object.values(texts)[0];
}
