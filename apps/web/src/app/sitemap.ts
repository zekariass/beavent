import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { slugOf } from "@beavent/venue";
import { loadAllCategories, loadCity, loadPlaces } from "@/lib/discovery";
import { SITE_LANGUAGES } from "@/lib/site-languages";
import { siteUrl } from "@/lib/site-url";

/** Pages every visitor can open, without the language prefix. */
const STATIC_PAGES = [
  "",
  "/search",
  "/about",
  "/pricing",
  "/help",
  "/partner-help",
  "/terms",
  "/privacy",
];

/** At most this many pages of listings of each kind (50 each): a sitemap file holds 50,000 addresses, we are far below. */
const MAX_PAGES = 40;

/** Every listing of a kind (the API pages through them); a failure keeps what was read so far. */
async function listings(scope: "events" | undefined): Promise<{ path: string; at?: string }[]> {
  const out: { path: string; at?: string }[] = [];
  let cursor: string | undefined;
  try {
    for (let page = 0; page < MAX_PAGES; page++) {
      const result = await loadPlaces(scope ? { scope } : {}, { limit: 50, cursor });
      for (const item of result.items) out.push({ path: item.path, at: item.nextStartsAt });
      cursor = result.nextCursor;
      if (!cursor) break;
    }
  } catch {
    // Search engines get what we have; the next visit asks again.
  }
  return out;
}

/**
 * The sitemap: the static pages, the category landing pages that have places, every listed place (and its business) and
 * every public event, each in both site languages with the other as an alternate. Built from the API when asked.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  await connection();
  const origin = await siteUrl();
  const [places, events, landing] = await Promise.all([
    listings(undefined),
    listings("events"),
    landingPaths(),
  ]);
  const businesses = [...new Set(places.map((p) => p.path.split("/")[1]).filter(Boolean))];

  const entry = (
    path: string,
    changeFrequency: "daily" | "weekly" | "monthly",
    priority: number,
  ): MetadataRoute.Sitemap[number][] =>
    SITE_LANGUAGES.map((language) => ({
      url: `${origin}/${language}${path}`,
      changeFrequency,
      priority,
      alternates: {
        languages: Object.fromEntries(SITE_LANGUAGES.map((l) => [l, `${origin}/${l}${path}`])),
      },
    }));

  return [
    ...STATIC_PAGES.flatMap((p) =>
      entry(p, p === "" || p === "/search" ? "daily" : "monthly", p === "" ? 1 : 0.5),
    ),
    ...landing.flatMap((p) => entry(p, "daily", 0.8)),
    ...businesses.flatMap((b) => entry(`/b/${b}`, "weekly", 0.7)),
    ...places.flatMap((p) => entry(`/b${p.path}`, "weekly", 0.8)),
    ...events.flatMap((e) => entry(`/e${e.path}`, "daily", 0.8)),
  ];
}

/** `/addis-ababa/hair-salon` for each service category that has at least one place. */
async function landingPaths(): Promise<string[]> {
  try {
    const [{ city }, categories] = await Promise.all([loadCity(), loadAllCategories()]);
    const service = categories.filter((c) => c.kind === "SERVICE");
    const counts = await Promise.all(
      service.map((c) =>
        loadPlaces({}, { category: c.code, limit: 1 })
          .then((p) => p.items.length)
          .catch(() => 0),
      ),
    );
    return service
      .filter((_, i) => (counts[i] ?? 0) > 0)
      .map((c) => `/${slugOf(city.name)}/${slugOf(c.code)}`);
  } catch {
    return [];
  }
}
