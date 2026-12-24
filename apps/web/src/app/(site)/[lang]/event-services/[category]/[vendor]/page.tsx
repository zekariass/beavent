import { defaultDisplayPreferences, formatDualDate } from "@beavent/calendar";
import { formatDuration } from "@beavent/i18n";
import { calendarLanguage, pick } from "@beavent/venue";
import {
  askPath,
  dualDay,
  eventServicesPath,
  fromPriceText,
  packageGuestsText,
  packagePriceText,
  vendorIdOf,
  vendorPath,
  type VendorDetail,
} from "@beavent/venue/vendors";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";
import { connection } from "next/server";
import { Icon } from "@/components/Icon";
import { SiteHeader } from "@/components/SiteHeader";
import { RatingInline, StarRow } from "@/components/reviews/Stars";
import { ListFailed } from "@/components/vendors/ListFailed";
import { VendorImage } from "@/components/vendors/VendorImage";
import { routeLanguage, SITE_LANGUAGES, translator } from "@/lib/i18n";
import { loadVendor } from "@/lib/vendors/data";

type Props = PageProps<"/[lang]/event-services/[category]/[vendor]">;

const day = (value: string | string[] | undefined) => {
  const text = Array.isArray(value) ? value[0] : value;
  return text && /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : undefined;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang, category, vendor: segment } = await params;
  const language = routeLanguage(lang);
  const t = translator(language);
  const id = vendorIdOf(segment);
  const vendor = id ? await loadVendor(language, id).catch(() => null) : null;
  if (!vendor) return { robots: { index: false } };
  const where = [vendor.landmark, vendor.area].filter(Boolean).join(", ");
  const about = pick(vendor.description, language);
  return {
    title: `${vendor.name} · ${vendor.categories.map((c) => pick(c.name, language)).join(", ")}`,
    description: about || t("vendorsWeb.meta.vendor.description", { name: vendor.name, where }),
    openGraph: {
      title: vendor.name,
      images: vendor.coverUrl ? [vendor.coverUrl] : undefined,
    },
    alternates: {
      languages: Object.fromEntries(
        SITE_LANGUAGES.map((l) => [l, `/${l}/event-services/${category}/${segment}`]),
      ),
    },
  };
}

/**
 * A vendor's page: cover, rating and where it is, what it did before, the packages with all-in prices, the deposit and
 * cancellation terms, the latest reviews, and "Ask for a quote" as the one primary action (a column beside the page on
 * desktop, a bar at the bottom on phones). The date and guests chosen in the list come along.
 */
export default async function VendorPage({ params, searchParams }: Props) {
  await connection();
  const { lang, category: categorySlug, vendor: segment } = await params;
  const language = routeLanguage(lang);
  const t = translator(language);
  const query = await searchParams;
  const date = day(query.date);
  const id = vendorIdOf(segment);
  if (!id) notFound();
  let vendor: VendorDetail | null;
  try {
    vendor = await loadVendor(language, id, date);
  } catch {
    return (
      <div className="flex min-h-full flex-1 flex-col">
        <SiteHeader language={language} path={`/event-services/${categorySlug}/${segment}`} />
        <main className="bv-column flex max-w-4xl flex-1 flex-col py-8">
          <ListFailed language={language} message={t("eventServices.profile.error")} />
        </main>
      </div>
    );
  }
  if (!vendor) notFound();

  // The category is the one of the address when the vendor offers it, else the vendor's first.
  const category =
    vendor.categories.find((c) => c.code.toLowerCase().replace(/_/g, "-") === categorySlug) ??
    vendor.categories[0];
  if (!category) notFound();
  const carry = new URLSearchParams();
  if (date) carry.set("date", date);
  const guests = Number(Array.isArray(query.guests) ? query.guests[0] : query.guests);
  if (Number.isInteger(guests) && guests >= 1) carry.set("guests", String(guests));
  const area = Array.isArray(query.area) ? query.area[0] : query.area;
  if (area) carry.set("area", area);
  const canonical = vendorPath(language, category.code, vendor);
  if (`/${language}/event-services/${categorySlug}/${segment}` !== canonical)
    permanentRedirect(`${canonical}${carry.size ? `?${carry}` : ""}`);

  const ask = askPath(language, category.code, vendor, {
    date,
    guests: carry.get("guests") ?? undefined,
    area,
  });
  const where = [vendor.landmark, vendor.area].filter(Boolean).join(", ");
  const about = pick(vendor.description, language);
  const from = fromPriceText(vendor.fromPrice, vendor.fromPricing, language, t);
  const reply = vendor.typicalReplyMinutes
    ? t("eventServices.reply", { time: formatDuration(vendor.typicalReplyMinutes, t) })
    : null;
  const guestsText = packageGuestsText(vendor, t);
  const hero = vendor.coverUrl ?? vendor.logoUrl;
  const prefs = defaultDisplayPreferences(calendarLanguage(language), vendor.timezone);
  const dateText = date ? dualDay(date, language, { weekday: true, year: false }).primary : "";
  const focus = "focus-visible:outline-2 focus-visible:outline-focus";

  return (
    <div className="flex min-h-full flex-1 flex-col">
      <SiteHeader language={language} path={`/event-services/${categorySlug}/${segment}`} />
      <main className="bv-container flex flex-1 flex-col gap-8 pt-6 pb-28 lg:pb-16">
        <Link
          href={eventServicesPath(language, category.code)}
          className={`bv-type-label inline-flex min-h-12 items-center gap-1 self-start text-primary hover:text-primary-pressed ${focus}`}
        >
          <Icon name="chevronLeft" size={18} />
          {pick(category.name, language)}
        </Link>
        <VendorImage
          url={hero}
          name={vendor.name}
          alt={pick(vendor.coverAltText, language) || vendor.name}
          eager
          className="aspect-[3/2] w-full rounded-xl sm:aspect-[3/1]"
        />

        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start lg:gap-12">
          <div className="flex min-w-0 flex-col gap-8">
            <section className="flex flex-col gap-2">
              <h1 className="bv-display-m">{vendor.name}</h1>
              <p className="bv-type-body text-fg-muted">
                {vendor.categories.map((c) => pick(c.name, language)).join(" · ")}
              </p>
              {where ? (
                <p className="bv-type-label text-fg-muted">
                  {t("vendorsWeb.profile.worksFrom", { where })}
                </p>
              ) : null}
              {vendor.rating !== undefined && vendor.reviewCount > 0 ? (
                <a href="#reviews" className="self-start hover:text-primary">
                  <RatingInline
                    average={vendor.rating}
                    count={vendor.reviewCount}
                    language={language}
                  />
                </a>
              ) : null}
              {guestsText ? <p className="bv-type-caption text-fg-muted">{guestsText}</p> : null}
              {about ? <p className="bv-type-body mt-1 max-w-prose text-fg">{about}</p> : null}
            </section>

            {date ? (
              <p
                role="status"
                className={`bv-type-body rounded-lg px-4 py-3 text-fg ${
                  vendor.available === false ? "bg-warning-subtle" : "bg-success-subtle"
                }`}
              >
                {vendor.available === false
                  ? t("eventServices.profile.busy", { name: vendor.name, date: dateText })
                  : t("vendorsWeb.profile.free", { name: vendor.name, date: dateText })}
              </p>
            ) : null}

            {vendor.packages.length > 0 ? (
              <section id="packages" className="flex flex-col gap-3">
                <h2 className="bv-type-title1 text-fg">{t("eventServices.profile.packages")}</h2>
                <p className="bv-type-caption text-fg-muted">
                  {t("eventServices.profile.packagesNote")}
                </p>
                <ul className="divide-y divide-border border-y border-border">
                  {vendor.packages.map((pkg) => {
                    const facts = [
                      pick(pkg.description, language),
                      packageGuestsText(pkg, t),
                      pkg.hours ? t("eventServices.pkg.hours", { hours: pkg.hours }) : null,
                    ]
                      .filter(Boolean)
                      .join(" · ");
                    return (
                      <li key={pkg.id} className="flex items-start justify-between gap-4 py-3">
                        <span className="flex min-w-0 flex-col gap-1">
                          <span className="bv-type-body text-fg">{pick(pkg.name, language)}</span>
                          {facts ? (
                            <span className="bv-type-caption text-fg-muted">{facts}</span>
                          ) : null}
                        </span>
                        <span className="bv-type-body-strong shrink-0 text-end text-fg">
                          {packagePriceText(pkg, language, t)}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ) : null}

            {vendor.gallery.length > 0 ? (
              <section id="past-events" className="flex flex-col gap-3">
                <h2 className="bv-type-title1 text-fg">{t("eventServices.profile.pastEvents")}</h2>
                <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                  {vendor.gallery.map((photo, i) => (
                    <li key={photo.url + i}>
                      <VendorImage
                        url={photo.url}
                        name={vendor.name}
                        alt={
                          pick(photo.alt, language) ||
                          t("vendorsWeb.profile.photoAlt", {
                            n: i + 1,
                            total: vendor.gallery.length,
                            name: vendor.name,
                          })
                        }
                        className="aspect-square w-full rounded-lg"
                      />
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            <section id="terms" className="flex flex-col gap-3">
              <h2 className="bv-type-title1 text-fg">{t("eventServices.profile.terms")}</h2>
              <p className="bv-type-body max-w-prose text-fg-muted">
                {vendor.freeCancelDays > 0
                  ? t("eventServices.profile.termsBody", {
                      percent: vendor.depositPercent,
                      days: vendor.freeCancelDays,
                    })
                  : t("eventServices.profile.termsNoRefund", { percent: vendor.depositPercent })}
              </p>
            </section>

            <section id="reviews" className="flex scroll-mt-16 flex-col gap-3">
              <h2 className="bv-type-title1 text-fg">{t("eventServices.profile.reviews")}</h2>
              {vendor.reviews.length === 0 ? (
                <p className="bv-type-body text-fg-muted">{t("eventServices.profile.noReviews")}</p>
              ) : (
                <ul className="divide-y divide-border border-y border-border">
                  {vendor.reviews.map((review) => (
                    <li key={review.id} className="flex flex-col gap-1 py-4">
                      <StarRow rating={review.rating} language={language} />
                      {review.body ? (
                        <p className="bv-type-body max-w-prose text-fg">{review.body}</p>
                      ) : null}
                      <p className="bv-type-caption text-fg-muted">
                        {[
                          review.author,
                          formatDualDate(review.createdAt, prefs, { year: false }).primary,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          {/* The ask column on desktop; a bar fixed to the bottom on phones. */}
          <aside className="fixed inset-x-0 bottom-0 z-20 bg-surface-raised px-4 py-3 shadow-sticky lg:sticky lg:top-6 lg:bottom-auto lg:rounded-xl lg:p-6 lg:shadow-raised">
            <div className="flex flex-col gap-3">
              <h2 className="bv-type-title1 hidden text-fg lg:block">
                {t("vendorsWeb.profile.askTitle", { name: vendor.name })}
              </h2>
              {from || reply ? (
                <p className="bv-type-label text-fg">
                  {from}
                  {reply ? (
                    <span className="bv-type-caption block font-normal text-fg-muted">{reply}</span>
                  ) : null}
                </p>
              ) : null}
              <Link
                href={ask}
                className={`bv-type-label inline-flex min-h-13 items-center justify-center rounded-md bg-brand-gradient px-5 text-on-gradient hover:brightness-110 focus-visible:outline-offset-2 ${focus}`}
              >
                {t("eventServices.profile.ask")}
              </Link>
              {vendor.phone ? (
                <a
                  href={`tel:${vendor.phone}`}
                  className={`bv-type-label hidden min-h-12 items-center justify-center gap-2 rounded-md border border-border-strong bg-surface-raised px-5 text-fg hover:bg-surface lg:inline-flex ${focus}`}
                >
                  <Icon name="phone" size={18} />
                  {t("eventServices.profile.call")}
                </a>
              ) : null}
              <p className="bv-type-caption hidden text-fg-muted lg:block">
                {t("vendorsWeb.profile.noPay")}
              </p>
            </div>
          </aside>
        </div>
      </main>
    </div>
  );
}
