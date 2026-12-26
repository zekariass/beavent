import { connection } from "next/server";
import Link from "next/link";
import { lastVisitText, pick, todayIn } from "@beavent/venue";
import { EventCard } from "@/components/discovery/EventCard";
import { PlaceImage } from "@/components/discovery/PlaceImage";
import { VenueCard } from "@/components/discovery/VenueCard";
import { CategoryChips } from "@/components/discovery/CategoryChips";
import { Rail } from "@/components/discovery/Rail";
import { SearchBar } from "@/components/discovery/SearchBar";
import { VenueResultRow } from "@/components/discovery/VenueResultRow";
import { SiteHeader } from "@/components/SiteHeader";
import { loadBookAgain, savedLocationIds } from "@/lib/customer/saved";
import { loadCategories, loadCity, loadPlaces } from "@/lib/discovery";
import { routeLanguage, translator } from "@/lib/i18n";
import { searchHref } from "@/lib/search-filters";
import { loadVendorCategories } from "@/lib/vendors/data";
import { eventServicesPath } from "@beavent/venue/vendors";

/** The market's time zone, for "today". */
const MARKET_TIME_ZONE = "Africa/Addis_Ababa";
/** Below this many places the groups would only repeat each other: one list of everything instead (DD12). */
const MIN_PLACES_FOR_GROUPS = 8;
const MIN_PER_GROUP = 3;

/** Explore on the web (C-1): search, categories, and groups of places; a single list while the market is small. */
export default async function HomePage({ params }: PageProps<"/[lang]">) {
  await connection();
  const language = routeLanguage((await params).lang);
  const t = translator(language);
  const today = todayIn(MARKET_TIME_ZONE);
  const [
    { city, areas },
    categories,
    all,
    availableToday,
    atHome,
    newest,
    events,
    saved,
    bookAgain,
    vendorCategories,
  ] = await Promise.all([
    loadCity(),
    loadCategories(),
    loadPlaces({}, { limit: 20 }),
    loadPlaces({ date: today }, { limit: 4 }),
    loadPlaces({ atHome: true }, { limit: 4 }),
    loadPlaces({ sort: "NEWEST" }, { limit: 4 }),
    loadPlaces({ scope: "events" }, { limit: 3 }),
    savedLocationIds(language),
    loadBookAgain(language),
    // The home page does not depend on event services: without them the section is left out.
    loadVendorCategories(language).catch(() => []),
  ]);
  const savedState = { signedIn: saved.signedIn, ids: new Set(saved.ids) };
  const cityName = pick(city.nameI18n ?? {}, language) || city.name;
  const total = all.total ?? all.items.length;
  const groups = total >= MIN_PLACES_FOR_GROUPS;
  const rails = [
    {
      title: t("home.freeToday", { area: cityName }),
      subtitle: t("home.freeToday.sub"),
      page: availableToday,
      href: searchHref(language, { date: today }),
    },
    {
      title: t("home.atHome"),
      subtitle: undefined,
      page: atHome,
      href: searchHref(language, { atHome: true }),
    },
    {
      title: t("home.newOnBeavent"),
      subtitle: undefined,
      page: newest,
      href: searchHref(language, { sort: "NEWEST" }),
    },
  ].filter((r) => r.page.items.length >= MIN_PER_GROUP);

  const collage = all.items.filter((i) => i.imageVariants.w960 ?? i.imageUrl).slice(0, 3);
  const bizPhoto = all.items.find((i, n) => n >= 3 && (i.imageVariants.w960 ?? i.imageUrl));
  const eventItems = events.items.filter((i) => i.kind === "EVENT");
  const showEvents = eventItems.length >= MIN_PER_GROUP;

  return (
    <div className="flex min-h-full flex-1 flex-col">
      <SiteHeader language={language} path="" />
      <main className="flex flex-1 flex-col">
        <section className="bv-container grid items-center gap-10 pt-10 pb-14 lg:grid-cols-[minmax(0,37.5rem)_minmax(0,1fr)] lg:gap-16 lg:pt-[4.5rem] lg:pb-24">
          <div className="flex flex-col items-start gap-6">
            <p className="bv-type-label text-primary">
              {t("home.hero.eyebrow", { city: cityName })}
            </p>
            <h1 className="bv-display-xl text-balance">
              {t("home.hero.line1")}
              <br />
              {t("home.hero.line2")}
            </h1>
            <p className="bv-type-body max-w-[34rem] text-fg-muted">{t("home.hero.body")}</p>
            <SearchBar language={language} filters={{}} city={city} areas={areas} />
            {total > 0 ? (
              <p className="bv-type-caption text-fg-muted">
                {t("home.hero.note", { places: t("brand.places", { count: total }) })}
              </p>
            ) : null}
          </div>
          {collage.length === 3 ? (
            <div aria-hidden="true" className="hidden h-[35rem] grid-cols-2 gap-5 lg:grid">
              <PlaceImage
                url={collage[0]!.imageUrl}
                variants={collage[0]!.imageVariants}
                name=""
                size="w960"
                className="mt-10 h-[25rem] w-full rounded-xl"
              />
              <div className="flex flex-col gap-5">
                {[collage[1]!, collage[2]!].map((item) => (
                  <PlaceImage
                    key={item.id}
                    url={item.imageUrl}
                    variants={item.imageVariants}
                    name=""
                    size="w960"
                    className="h-[15rem] w-full rounded-xl"
                  />
                ))}
              </div>
            </div>
          ) : null}
        </section>

        <div className="bv-container flex flex-col gap-14 pb-20">
          {categories.length >= MIN_PER_GROUP ? (
            <section className="flex flex-col gap-3">
              <h2 className="bv-type-title2 text-fg">{t("home.browse")}</h2>
              <CategoryChips categories={categories} city={city} language={language} />
            </section>
          ) : null}

          {bookAgain.length > 0 ? (
            <section className="flex flex-col gap-6">
              <h2 className="bv-display-m">{t("home.bookAgain")}</h2>
              <ul className="grid grid-cols-2 gap-x-4 gap-y-8 lg:grid-cols-4 lg:gap-x-6">
                {bookAgain.map(({ visit, item }) => (
                  <VenueCard
                    key={visit.locationId}
                    item={item}
                    language={language}
                    save={{
                      signedIn: savedState.signedIn,
                      saved: savedState.ids.has(visit.locationId),
                    }}
                    extra={lastVisitText(visit, t)}
                    action={{
                      href: `/${language}/b/${visit.businessSlug}/${visit.locationSlug}/book`,
                      label: t("bookAgain.action"),
                    }}
                  />
                ))}
              </ul>
            </section>
          ) : null}

          {total === 0 ? (
            <section className="flex flex-col items-start gap-2 py-6">
              <h2 className="bv-type-title1 text-fg">
                {t("home.empty.title", { city: cityName })}
              </h2>
              <p className="bv-type-body max-w-prose text-fg-muted">{t("home.empty.body")}</p>
            </section>
          ) : groups && rails.length > 0 ? (
            rails.map((rail) => (
              <Rail
                save={savedState}
                key={rail.title}
                title={rail.title}
                subtitle={rail.subtitle}
                items={rail.page.items}
                language={language}
                seeAllHref={rail.href}
              />
            ))
          ) : null}

          {total > 0 && (!groups || rails.length === 0) ? (
            <section className="flex flex-col gap-4">
              <h2 className="bv-display-m">{t("home.allPlaces", { city: cityName })}</h2>
              <ul className="grid gap-x-10 md:grid-cols-2">
                {all.items.map((item) => (
                  <VenueResultRow
                    key={item.id}
                    item={item}
                    language={language}
                    save={{
                      signedIn: savedState.signedIn,
                      saved: savedState.ids.has(item.locationId ?? ""),
                    }}
                  />
                ))}
              </ul>
              {total > all.items.length ? (
                <Link
                  href={searchHref(language, {})}
                  className="bv-type-label inline-flex min-h-12 items-center self-start rounded-md border border-border-strong bg-surface-raised px-5 text-fg hover:bg-surface focus-visible:outline-2 focus-visible:outline-focus"
                >
                  {t("home.seeAll")}
                </Link>
              ) : null}
            </section>
          ) : null}
        </div>

        {showEvents ? (
          <section className="bg-brand-gradient-diagonal py-20 text-on-gradient">
            <div className="bv-container flex flex-col gap-8">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div className="flex min-w-0 flex-col gap-2">
                  <p className="bv-type-label">{t("home.events.kicker")}</p>
                  <h2 className="bv-display-l text-on-gradient">{t("home.events.title")}</h2>
                </div>
                <Link
                  href={searchHref(language, { scope: "events" })}
                  className="bv-type-label inline-flex min-h-12 shrink-0 items-center rounded-md border border-on-gradient px-5 text-on-gradient hover:bg-on-gradient/10 focus-visible:outline-2 focus-visible:outline-on-gradient"
                >
                  {t("home.events.all")}
                </Link>
              </div>
              <ul className="grid gap-8 sm:grid-cols-2 lg:grid-cols-3 lg:gap-6">
                {eventItems.slice(0, 3).map((item) => (
                  <EventCard key={item.id} item={item} language={language} onBand />
                ))}
              </ul>
            </div>
          </section>
        ) : null}

        {vendorCategories.length > 0 ? (
          <section className="bv-container flex flex-col items-start gap-5 pt-16 lg:pt-20">
            <h2 className="bv-display-m">{t("vendorsWeb.home.title")}</h2>
            <p className="bv-type-body max-w-[40rem] text-fg-muted">{t("vendorsWeb.home.body")}</p>
            <ul className="flex flex-wrap gap-2">
              {vendorCategories.map((c) => (
                <li key={c.id}>
                  <Link
                    href={eventServicesPath(language, c.code)}
                    className="bv-type-label inline-flex min-h-12 items-center rounded-full border border-border-strong px-4 text-fg hover:border-primary focus-visible:outline-2 focus-visible:outline-focus"
                  >
                    {pick(c.name, language)}
                  </Link>
                </li>
              ))}
            </ul>
            <Link
              href={eventServicesPath(language)}
              className="bv-type-label inline-flex min-h-12 items-center rounded-md border border-border-strong bg-surface-raised px-5 text-fg hover:bg-surface focus-visible:outline-2 focus-visible:outline-focus"
            >
              {t("vendorsWeb.home.all")}
            </Link>
          </section>
        ) : null}

        <section className="bv-container grid items-center gap-10 py-16 lg:grid-cols-2 lg:gap-16 lg:py-24">
          <div className="flex max-w-[34rem] flex-col items-start gap-5">
            <p className="bv-type-label text-primary">{t("home.biz.kicker")}</p>
            <h2 className="bv-display-l text-balance">{t("home.biz.title")}</h2>
            <p className="bv-type-body text-fg-muted">{t("home.biz.body")}</p>
            <div className="flex flex-wrap gap-3">
              <Link
                href={`/${language}/business`}
                className="bv-type-label inline-flex min-h-13 items-center justify-center rounded-md border border-border-strong bg-surface-raised px-6 text-fg hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
              >
                {t("nav.listBusiness")}
              </Link>
              <Link
                href={`/${language}/business`}
                className="bv-type-label inline-flex min-h-13 items-center justify-center rounded-md px-6 text-primary hover:text-primary-pressed focus-visible:outline-2 focus-visible:outline-focus"
              >
                {t("home.biz.how")}
              </Link>
            </div>
          </div>
          {bizPhoto ? (
            <div aria-hidden="true" className="hidden lg:block">
              <PlaceImage
                url={bizPhoto.imageUrl}
                variants={bizPhoto.imageVariants}
                name=""
                size="w960"
                className="h-[26rem] w-full rounded-xl"
              />
            </div>
          ) : null}
        </section>
      </main>
    </div>
  );
}
