import { createTranslator, type Language } from "@beavent/i18n";
import { notFound } from "next/navigation";
import { isSiteLanguage, SITE_LANGUAGES, type SiteLanguage } from "@/lib/site-languages";

export { SITE_LANGUAGES };

/** The language of a [lang] route, or 404 for anything else (the site is served in `SITE_LANGUAGES` only). */
export function routeLanguage(value: string): SiteLanguage {
  if (!isSiteLanguage(value)) notFound();
  return value;
}

export const translator = (language: Language) => createTranslator(language);
