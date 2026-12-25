import Link from "next/link";
import { routeLanguage, translator } from "@/lib/i18n";
import { portalApi, unwrap } from "@/lib/business/session";
import { WaitlistEntries } from "./WaitlistEntries";

/** Booking at the front desk: any calendar, or one's own (a time offered by hand is checked for the person too). */
const OFFER_PERMISSIONS = ["appointments.manage", "appointments.manage_own"];

/** Who is waiting for a time at a location, oldest first (S-15, the business's side); the team can offer a time. */
export default async function WaitlistPage({
  params,
  searchParams,
}: PageProps<"/[lang]/business/o/[orgId]/calendar/waitlist">) {
  const { lang, orgId } = await params;
  const query = (await searchParams) as { location?: string };
  const language = routeLanguage(lang);
  const t = translator(language);
  const api = await portalApi(language);
  const [locationList, me] = await Promise.all([
    api.GET("/v1/orgs/{orgId}/locations", { params: { path: { orgId } } }).then(unwrap),
    api.GET("/v1/me").then(unwrap),
  ]);
  const locations = locationList.items.filter((l) => l.status === "ACTIVE");
  const location = locations.find((l) => l.id === query.location) ?? locations[0];
  const entries = location
    ? unwrap(
        await api.GET("/v1/orgs/{orgId}/waitlist", {
          params: { path: { orgId }, query: { locationId: location.id } },
        }),
      ).items
    : [];
  const membership = me.memberships.find((m) => m.orgId === orgId);
  const canOffer =
    !!membership &&
    (membership.isOwner || OFFER_PERMISSIONS.some((p) => membership.permissions.includes(p)));
  const base = `/${language}/business/o/${orgId}`;
  return (
    <>
      <div className="flex flex-col gap-1">
        <Link href={`${base}/calendar`} className="bv-type-label text-fg-muted hover:text-fg">
          ‹ {t("portal.nav.calendar")}
        </Link>
        <h1 className="bv-type-display text-balance">{t("portal.waitlist.title")}</h1>
        <p className="bv-type-body text-fg-muted">{t("portal.waitlist.intro")}</p>
      </div>
      {entries.length === 0 ? (
        <p className="bv-type-body text-fg-muted">{t("portal.waitlist.empty")}</p>
      ) : (
        <WaitlistEntries language={language} orgId={orgId} entries={entries} canOffer={canOffer} />
      )}
    </>
  );
}
