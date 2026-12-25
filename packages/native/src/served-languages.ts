import { isLanguage, negotiateLanguage, type Language } from "@beavent/i18n";

/**
 * The languages the apps are served in: Amharic and English. Oromo has a catalogue of a few keys only and is not
 * offered until it is translated (docs/06 §2.2); add it here when it is, and nowhere else (the web's counterpart is
 * `SITE_LANGUAGES`).
 */
export const SERVED_LANGUAGES = ["am", "en"] as const satisfies readonly Language[];

export const isServedLanguage = (value: unknown): value is (typeof SERVED_LANGUAGES)[number] =>
  isLanguage(value) && (SERVED_LANGUAGES as readonly string[]).includes(value);

/** The device's language when the apps serve it, otherwise Amharic (an Oromo phone starts in Amharic, not in blanks). */
export function deviceServedLanguage(locales: readonly string[]): Language {
  const language = negotiateLanguage(locales);
  return isServedLanguage(language) ? language : "am";
}

/**
 * What was stored with a language the apps no longer serve (a choice made when Oromo was listed): the language is
 * dropped so the device's language applies; everything else the person chose is kept.
 */
export function withServedLanguage<T extends { language?: Language }>(stored: T): T {
  if (stored.language === undefined || isServedLanguage(stored.language)) return stored;
  const { language: _dropped, ...rest } = stored;
  return rest as T;
}

/**
 * The languages to choose from in a list: the served ones. A language that is no longer offered (a filter kept from
 * before) stays in the list while it is the chosen one, so what narrows the results is still visible.
 */
export function languageChoices(chosen?: string): Language[] {
  const codes: Language[] = [...SERVED_LANGUAGES];
  if (chosen && isLanguage(chosen) && !codes.includes(chosen)) codes.push(chosen);
  return codes;
}
