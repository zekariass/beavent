import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { pick, todayIn } from "@beavent/venue";
import { dualDayShort, eventServicesPath } from "@beavent/venue/vendors";
import { SiteHeader } from "@/components/SiteHeader";
import { ListFailed } from "@/components/vendors/ListFailed";
import { VendorFilters } from "@/components/vendors/VendorFilters";
import { filterQuery } from "@/lib/vendors/filter-query";
import { VendorList } from "@/components/vendors/VendorList";
import { routeLanguage, SITE_LANGUAGES, translator } from "@/lib/i18n";
import {
  categoryBySlug,
  loadAreas,
  loadVendorCategories,
  loadVendors,
  parseListFilters,
} from "@/lib/vendors/data";

type Props = PageProps<"/[lang]/event-services/[category]">;

/** The market's time zone, for "today". */
const MARKET_TIME_ZONE = "Africa/Addis_Ababa";

const cityOf = async (language: "am" | "en") => {
  const { city, areas } = await loadAreas();
  return { areas, name: pick(city.nameI18n ?? {}, language) || city.name };
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang, category: slug } = await params;
  const language = routeLanguage(lang);
  const t = translator(language);
  const [categories, city] = await Promise.all([
    loadVendorCategories(language).catch(() => null),
    cityOf(language).catch(() => null),
  ]);
  const category = categories ? categoryBySlug(categories, slug) : undefined;
  if (!category) return { robots: { index: false } };
  const names = { category: pick(category.name, language), city: city?.name ?? "" };
  const count = await loadVendors(language, category.code, {}, [], { limit: 1 })
    .then((p) => p.items.length)
    .catch(() => 0);
  return {
    title: t("vendorsWeb.meta.category.title", names),
    description: t("vendorsWeb.meta.category.description", names),
    // A page with nothing on it is not worth indexing yet.
    robots: count > 0 ? undefined : { index: false, follow: true },
    alternates: {
      languages: Object.fromEntries(SITE_LANGUAGES.map((l) => [l, `/${l}/event-services/${slug}`])),
    },
  };
}

/**
 * The vendors of one kind: the date, the number of guests and the area narrow the list (in the address, so it can be
 * shared), best rated first. What was chosen travels on to the vendor's page and the request.
 */
export default async function CategoryPage({ params, searchParams }: Props) {
  await connection();
  const { lang, category: slug } = await params;
  const language = routeLanguage(lang);
  const t = translator(language);
  const [categories, city] = await Promise.all([
    loadVendorCategories(language).catch(() => null),
    cityOf(language).catch(() => null),
  ]);
  const category = categories ? categoryBySlug(categories, slug) : undefined;
  if (categories && !category) notFound();

  const areas = city?.areas ?? [];
  const filters = parseListFilters(await searchParams, areas);
  const today = todayIn(MARKET_TIME_ZONE);
  const page = category
    ? await loadVendors(language, category.code, filters, areas).catch(() => null)
    : null;
  const name = category ? pick(category.name, language) : "";
  const cityName = city?.name ?? "";
  const query = filterQuery(filters);
  const here = eventServicesPath(language, category?.code);
  const filtered = Boolean(filters.date || filters.guests || filters.area);
  const dateLabel = filters.date ? dualDayShort(filters.date, language) : "";
  const count = page?.items.length ?? 0;

  return (
    <div className="flex min-h-full flex-1 flex-col">
      <SiteHeader language={language} path={`/event-services/${slug}${query ? `?${query}` : ""}`} />
      <main className="bv-container flex flex-1 flex-col gap-6 pt-8 pb-16">
        <Link
          href={eventServicesPath(language)}
          className="bv-type-label inline-flex min-h-12 items-center self-start text-primary hover:text-primary-pressed focus-visible:outline-2 focus-visible:outline-focus"
        >
          {t("vendorsWeb.all")}
        </Link>
        {category && page ? (
          <>
            <header className="flex flex-col gap-3">
              <h1 className="bv-display-l">
                {t("vendorsWeb.meta.category.title", { category: name, city: cityName })}
              </h1>
              <p className="bv-type-body max-w-2xl text-lg text-fg-muted">
                {t("vendorsWeb.list.intro", { city: cityName })}
              </p>
            </header>
            <VendorFilters
              language={language}
              filters={filters}
              today={today}
              cityName={cityName}
              areas={areas.map((a) => ({
                code: a.code ?? a.id,
                name: a.name,
                nameI18n: a.nameI18n ?? {},
              }))}
            />
            <p aria-live="polite" className="bv-type-label text-fg-muted">
              {page.items.length === 0
                ? ""
                : filters.date && !page.next
                  ? t("eventServices.list.countFree", { count, date: dateLabel })
                  : page.next
                    ? t("eventServices.vendorsMore", { count })
                    : t("eventServices.list.count", { count })}
            </p>
            {page.items.length === 0 ? (
              <div className="flex flex-col items-start gap-4 py-6">
                <h2 className="bv-type-title2 text-fg">{t("eventServices.list.empty.title")}</h2>
                <p className="bv-type-body max-w-prose text-fg-muted">
                  {t("eventServices.list.empty.body")}
                </p>
                {filtered ? (
                  <Link
                    href={here}
                    className="bv-type-label inline-flex min-h-12 items-center rounded-md border border-border-strong bg-surface-raised px-5 text-fg hover:bg-surface focus-visible:outline-2 focus-visible:outline-focus"
                  >
                    {t("eventServices.list.empty.clear")}
                  </Link>
                ) : null}
              </div>
            ) : (
              <VendorList
                key={query}
                initial={page}
                language={language}
                category={category.code}
                filters={filters}
                carry={query}
              />
            )}
            {categories && categories.length > 1 ? (
              <section className="mt-6 flex flex-col gap-4">
                <h2 className="bv-type-title1 text-fg">{t("vendorsWeb.all")}</h2>
                <ul className="flex flex-wrap gap-2">
                  {categories.map((c) => (
                    <li key={c.id}>
                      <Link
                        href={eventServicesPath(language, c.code)}
                        aria-current={c.code === category.code ? "page" : undefined}
                        className={`bv-type-label inline-flex min-h-12 items-center rounded-full border px-4 hover:border-primary focus-visible:outline-2 focus-visible:outline-focus ${
                          c.code === category.code
                            ? "border-primary bg-primary-subtle text-fg"
                            : "border-border-strong text-fg"
                        }`}
                      >
                        {pick(c.name, language)}
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </>
        ) : (
          <ListFailed language={language} message={t("eventServices.list.error")} />
        )}
      </main>
    </div>
  );
}
