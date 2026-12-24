import { latestEventDay, vendorIdOf, vendorPath } from "@beavent/venue/vendors";
import { todayIn } from "@beavent/venue";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Icon } from "@/components/Icon";
import { SiteHeader } from "@/components/SiteHeader";
import { AskForm } from "@/components/vendors/AskForm";
import { ListFailed } from "@/components/vendors/ListFailed";
import { customerApi } from "@/lib/customer/session";
import { routeLanguage, translator } from "@/lib/i18n";
import { areaByCode, loadAreas, loadVendor, parseListFilters } from "@/lib/vendors/data";

type Props = PageProps<"/[lang]/event-services/[category]/[vendor]/ask">;

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** Ask for a quote on the web: the form for one vendor (and a few more of the same kind). */
export default async function AskPage({ params, searchParams }: Props) {
  await connection();
  const { lang, category: categorySlug, vendor: segment } = await params;
  const language = routeLanguage(lang);
  const t = translator(language);
  const id = vendorIdOf(segment);
  if (!id) notFound();
  let vendor;
  try {
    vendor = await loadVendor(language, id);
  } catch {
    return (
      <div className="flex min-h-full flex-1 flex-col">
        <SiteHeader language={language} path={`/event-services/${categorySlug}/${segment}/ask`} />
        <main className="bv-column flex max-w-3xl flex-1 flex-col py-8">
          <ListFailed language={language} message={t("eventServices.profile.error")} />
        </main>
      </div>
    );
  }
  if (!vendor) notFound();
  const category =
    vendor.categories.find((c) => c.code.toLowerCase().replace(/_/g, "-") === categorySlug) ??
    vendor.categories[0];
  if (!category) notFound();

  const { areas } = await loadAreas().catch(() => ({ areas: [] }));
  const filters = parseListFilters(await searchParams, areas);
  const today = todayIn(vendor.timezone);
  const signedIn = (await customerApi(language)) !== null;

  return (
    <div className="flex min-h-full flex-1 flex-col">
      <SiteHeader language={language} path={`/event-services/${categorySlug}/${segment}/ask`} />
      <main className="bv-column flex max-w-3xl flex-1 flex-col gap-6 py-6 pb-16">
        <Link
          href={vendorPath(language, category.code, vendor)}
          className="bv-type-label inline-flex min-h-12 items-center gap-1 self-start text-primary hover:text-primary-pressed focus-visible:outline-2 focus-visible:outline-focus"
        >
          <Icon name="chevronLeft" size={18} />
          {t("vendorsWeb.ask.back", { name: vendor.name })}
        </Link>
        <h1 className="bv-display-m">{t("eventServices.ask.title")}</h1>
        <AskForm
          language={language}
          vendor={{ id: vendor.id, name: vendor.name }}
          category={category.code}
          areaCode={filters.area}
          areaId={areaByCode(areas, filters.area)?.id}
          initial={{
            eventOn: filters.date && filters.date >= today ? filters.date : "",
            guests: filters.guests ? String(filters.guests) : "",
          }}
          today={today}
          maxDay={latestEventDay(today)}
          signedIn={signedIn}
        />
      </main>
    </div>
  );
}
