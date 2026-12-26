import Link from "next/link";
import { formatDualDate, defaultDisplayPreferences } from "@beavent/calendar";
import { formatDisplay, money } from "@beavent/money";
import { calendarLanguage, dualInline, todayIn } from "@beavent/venue";
import { PageHeader, textButtonClass } from "@/components/business/ui";
import { areaOptions } from "@/lib/business/areas";
import { portalApi, unwrap } from "@/lib/business/session";
import { ZONE, addDays } from "@/lib/business/zone";
import { routeLanguage, translator } from "@/lib/i18n";
import { ClosuresPanel } from "../ClosuresPanel";
import { LocationForm } from "../LocationForm";
import { ServiceAreasPanel } from "../ServiceAreasPanel";

/** One location: its details and hours, the days it is closed, and (for at-home work) where it travels to. */
export default async function LocationPage({
  params,
}: PageProps<"/[lang]/business/o/[orgId]/settings/locations/[locationId]">) {
  const { lang, orgId, locationId } = await params;
  const language = routeLanguage(lang);
  const t = translator(language);
  const api = await portalApi(language);
  const today = todayIn(ZONE);
  const path = { orgId, locationId };
  const [location, areas, closures, serviceAreas] = await Promise.all([
    api.GET("/v1/orgs/{orgId}/locations/{locationId}", { params: { path } }).then(unwrap),
    areaOptions(language),
    api
      .GET("/v1/orgs/{orgId}/locations/{locationId}/closures", {
        params: { path, query: { from: today, to: addDays(today, 365) } },
      })
      .then(unwrap),
    api
      .GET("/v1/orgs/{orgId}/locations/{locationId}/service-areas", { params: { path } })
      .then(unwrap),
  ]);
  const display = defaultDisplayPreferences(calendarLanguage(language), ZONE);
  const day = (instant: string) => dualInline(formatDualDate(instant, display, { year: true }));
  const rows = closures.items
    .toSorted((a, b) => a.startsAt.localeCompare(b.startsAt))
    .map((c) => {
      // The end is the start of the day after the last closed day.
      const first = day(c.startsAt);
      const last = day(new Date(new Date(c.endsAt).getTime() - 1).toISOString());
      return { id: c.id, days: first === last ? first : `${first} – ${last}`, reason: c.reason };
    });
  const areaRows = serviceAreas.items.map((a) => ({
    id: a.id,
    name: a.name,
    detail: t("settings.area.detail", {
      fee: formatDisplay(money(a.travelFeeMinor, a.currency), language),
      minutes: a.travelMinutes,
    }),
  }));
  return (
    <div className="flex flex-col gap-10">
      <PageHeader
        back={
          <Link href={`/${language}/business/o/${orgId}/settings`} className={textButtonClass}>
            ‹ {t("settings.title")}
          </Link>
        }
        title={location.name}
        subtitle={t("settings.loc.editHint")}
      />
      <LocationForm
        language={language}
        orgId={orgId}
        legalEntityId={location.legalEntityId}
        areas={areas}
        edit={{ locationId, version: location.version }}
        initial={{
          name: location.name,
          adminAreaId: location.address.adminAreaId ?? "",
          landmark: location.address.landmark ?? "",
          addressLine: location.address.addressLine ?? "",
          latitude: location.address.geo ? String(location.address.geo.latitude) : "",
          longitude: location.address.geo ? String(location.address.geo.longitude) : "",
          phone: location.phone ?? "",
          email: location.email ?? "",
          serviceMode: location.serviceMode,
          onlineBooking: location.onlineBooking,
          closedOnPublicHolidays: location.closedOnPublicHolidays,
          hours: location.hours,
        }}
      />
      <ClosuresPanel
        language={language}
        orgId={orgId}
        locationId={locationId}
        today={today}
        closures={rows}
      />
      {location.serviceMode !== "ON_PREMISES" ? (
        <ServiceAreasPanel
          language={language}
          orgId={orgId}
          locationId={locationId}
          areas={areaRows}
          areaOptions={areas}
        />
      ) : null}
    </div>
  );
}
