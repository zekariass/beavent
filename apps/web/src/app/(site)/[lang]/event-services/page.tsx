import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { pick } from "@beavent/venue";
import { eventServicesPath, fromPriceText } from "@beavent/venue/vendors";
import { Icon } from "@/components/Icon";
import { SiteHeader } from "@/components/SiteHeader";
import { ListFailed } from "@/components/vendors/ListFailed";
import { VendorImage } from "@/components/vendors/VendorImage";
import { loadCity } from "@/lib/discovery";
import { routeLanguage, SITE_LANGUAGES, translator } from "@/lib/i18n";
import { loadCategoryPreviews, type CategoryPreview } from "@/lib/vendors/data";

type Props = PageProps<"/[lang]/event-services">;

const cityNameOf = async (language: "am" | "en") => {
  const { city } = await loadCity();
  return pick(city.nameI18n ?? {}, language) || city.name;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const language = routeLanguage((await params).lang);
  const t = translator(language);
  const city = await cityNameOf(language).catch(() => "");
  return {
    title: t("vendorsWeb.meta.title", { city }),
    description: t("vendorsWeb.meta.description", { city }),
    alternates: {
      languages: Object.fromEntries(SITE_LANGUAGES.map((l) => [l, eventServicesPath(l)])),
    },
  };
}

/**
 * Event services (the directory): the kinds of vendor for a wedding, a graduation or a company day, each with how many
 * there are and what it costs from. A row opens the vendors of that kind. One quiet list, no cards (DD9).
 */
export default async function EventServicesPage({ params }: Props) {
  await connection();
  const language = routeLanguage((await params).lang);
  const t = translator(language);
  const [city, previews] = await Promise.all([
    cityNameOf(language).catch(() => ""),
    loadCategoryPreviews(language).catch(() => null),
  ]);
  const found = previews?.filter((p) => p.count > 0 || p.more) ?? [];

  const row = (preview: CategoryPreview) => {
    const name = pick(preview.category.name, language);
    const vendors = preview.more
      ? t(city ? "eventServices.vendorsMoreIn" : "eventServices.vendorsMore", {
          count: preview.count,
          city,
        })
      : t(city ? "eventServices.vendorsIn" : "eventServices.vendors", {
          count: preview.count,
          city,
        });
    const from = preview.from
      ? fromPriceText(preview.from.money, preview.from.pricing, language, t)
      : null;
    return (
      <li key={preview.category.id}>
        <Link
          href={eventServicesPath(language, preview.category.code)}
          className="flex min-h-20 items-center gap-4 py-4 focus-visible:outline-2 focus-visible:outline-focus"
        >
          <VendorImage
            url={preview.coverUrl}
            name={name}
            className="size-20 shrink-0 rounded-lg text-2xl"
          />
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="bv-type-title2 text-fg">{name}</span>
            <span className="bv-type-caption text-fg-muted">
              {[vendors, from].filter(Boolean).join(" · ")}
            </span>
          </span>
          <span className="shrink-0 text-fg-muted">
            <Icon name="chevronRight" size={18} />
          </span>
        </Link>
      </li>
    );
  };

  return (
    <div className="flex min-h-full flex-1 flex-col">
      <SiteHeader language={language} path="/event-services" />
      <main className="bv-column flex max-w-4xl flex-1 flex-col gap-8 py-8">
        <header className="flex flex-col gap-3">
          <h1 className="bv-display-l">{t("eventServices.entry.title")}</h1>
          <p className="bv-type-body max-w-2xl text-lg text-fg-muted">{t("eventServices.intro")}</p>
        </header>
        {previews === null ? (
          <ListFailed language={language} message={t("eventServices.error")} />
        ) : found.length === 0 ? (
          <div className="flex flex-col gap-2 py-6">
            <h2 className="bv-type-title1 text-fg">{t("eventServices.categories.empty.title")}</h2>
            <p className="bv-type-body max-w-prose text-fg-muted">
              {t("eventServices.categories.empty.body")}
            </p>
          </div>
        ) : (
          <ul
            aria-label={t("eventServices.entry.title")}
            className="divide-y divide-border border-y border-border"
          >
            {found.map(row)}
          </ul>
        )}
        <section className="flex flex-col gap-3">
          <h2 className="bv-type-title1 text-fg">{t("vendorsWeb.how.title")}</h2>
          <ol className="flex max-w-2xl flex-col gap-2">
            {(["vendorsWeb.how.1", "vendorsWeb.how.2", "vendorsWeb.how.3"] as const).map(
              (key, i) => (
                <li key={key} className="bv-type-body flex gap-3 text-fg">
                  <span aria-hidden="true" className="w-5 shrink-0 text-fg-muted">
                    {i + 1}
                  </span>
                  <span>{t(key)}</span>
                </li>
              ),
            )}
          </ol>
        </section>
      </main>
    </div>
  );
}
