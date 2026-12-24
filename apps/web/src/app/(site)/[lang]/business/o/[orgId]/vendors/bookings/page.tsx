import Link from "next/link";
import { Blocked } from "@/components/vendors-console/Blocked";
import { BookingRow } from "@/components/vendors-console/Rows";
import { Tabs } from "@/components/vendors-console/Tabs";
import { PageHeader, listClass, secondaryButtonLargeClass } from "@/components/business/ui";
import { portalApi } from "@/lib/business/session";
import { routeLanguage, translator } from "@/lib/i18n";
import { mayOpen, vendorAccess } from "@/lib/vendors-console/access";

const PAGE_SIZE = 20;

/** Bookings: upcoming (held and confirmed, soonest first) or past (done and cancelled); the choice is in the address. */
export default async function BookingsPage({
  params,
  searchParams,
}: PageProps<"/[lang]/business/o/[orgId]/vendors/bookings">) {
  const { lang, orgId } = await params;
  const query = await searchParams;
  const language = routeLanguage(lang);
  const t = translator(language);
  const title = t("vendorConsole.bookings.title");
  const access = await vendorAccess(language, orgId);
  if (!mayOpen(access, "quotes")) return <Blocked language={language} title={title} />;
  const when = query.when === "past" ? "past" : "upcoming";
  const cursor = typeof query.cursor === "string" ? query.cursor : undefined;
  const { data, response } = await (
    await portalApi(language)
  ).GET("/v1/orgs/{orgId}/vendor-bookings", {
    params: { path: { orgId }, query: { when, limit: PAGE_SIZE, ...(cursor ? { cursor } : {}) } },
  });
  if (!data) throw new Error(`HTTP ${response.status}`);
  const base = `/${language}/business/o/${orgId}/vendors/bookings`;
  return (
    <>
      <PageHeader title={title} subtitle={t("vendorConsole.hub.bookingsHint")} />
      <Tabs
        label={title}
        tabs={(["upcoming", "past"] as const).map((tab) => ({
          href: `${base}?when=${tab}`,
          text: t(`vendorConsole.bookings.${tab}`),
          current: tab === when,
        }))}
      />
      {data.items.length === 0 && !cursor ? (
        <div role="status" className="flex max-w-160 flex-col gap-2 py-6">
          <p className="bv-type-title2">{t(`vendorConsole.bookings.empty.${when}`)}</p>
          <p className="bv-type-body text-fg-muted">{t("vendorConsole.bookings.emptyBody")}</p>
        </div>
      ) : (
        <>
          <ul className={listClass}>
            {data.items.map((booking) => (
              <li key={booking.id}>
                <BookingRow language={language} orgId={orgId} booking={booking} />
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-3">
            {cursor ? (
              <Link href={`${base}?when=${when}`} className={secondaryButtonLargeClass}>
                {t("vendorsConsole.bookings.first")}
              </Link>
            ) : null}
            {data.page.nextCursor ? (
              <Link
                href={`${base}?when=${when}&cursor=${encodeURIComponent(data.page.nextCursor)}`}
                className={secondaryButtonLargeClass}
              >
                {t("vendorsConsole.bookings.more")}
              </Link>
            ) : null}
          </div>
        </>
      )}
    </>
  );
}
