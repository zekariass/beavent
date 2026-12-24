import { isLanguage, type Language } from "@beavent/i18n";

/**
 * Languages the public site is served in (a URL prefix each): Amharic and English. Oromo has a catalogue of a few
 * keys only and is not enabled until it is translated (docs/06 §2.2); add it here when it is, and nowhere else.
 */
export const SITE_LANGUAGES = ["am", "en"] as const satisfies readonly Language[];
export type SiteLanguage = (typeof SITE_LANGUAGES)[number];

export const isSiteLanguage = (value: unknown): value is SiteLanguage =>
  isLanguage(value) && (SITE_LANGUAGES as readonly string[]).includes(value);

/** The best site language for an Accept-Language header: the first tag by preference that the site serves, else Amharic. */
export function negotiateSiteLanguage(header: string | null | undefined): SiteLanguage {
  const tags = (header ?? "")
    .split(",")
    .map((part) => {
      const [tag = "", ...params] = part.trim().split(";");
      const q = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
      return { tag: tag.toLowerCase().split("-")[0], q: q ? Number(q.slice(2)) : 1 };
    })
    .filter((p) => p.tag && p.q > 0)
    .sort((a, b) => b.q - a.q);
  for (const { tag } of tags) if (isSiteLanguage(tag)) return tag;
  return "am";
}
