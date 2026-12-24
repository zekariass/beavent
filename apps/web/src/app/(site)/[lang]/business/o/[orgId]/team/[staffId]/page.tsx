import { todayIn } from "@beavent/venue";
import { routeLanguage, translator } from "@/lib/i18n";
import { portalApi, unwrap } from "@/lib/business/session";
import { localized } from "@beavent/i18n";
import Link from "next/link";
import { textButtonClass } from "@/components/business/ui";
import { HoursForm } from "./HoursForm";
import { ProfileForm } from "./ProfileForm";

/** The next Monday (or today if it is Monday), in Addis Ababa. */
function nextMonday(): string {
  const today = new Date(`${todayIn("Africa/Addis_Ababa")}T00:00:00Z`);
  const offset = (8 - (today.getUTCDay() || 7)) % 7;
  return new Date(today.getTime() + offset * 86_400_000).toISOString().slice(0, 10);
}

export default async function StaffPage({
  params,
}: PageProps<"/[lang]/business/o/[orgId]/team/[staffId]">) {
  const { lang, orgId, staffId } = await params;
  const language = routeLanguage(lang);
  const t = translator(language);
  const api = await portalApi(language);
  const staff = unwrap(
    await api.GET("/v1/orgs/{orgId}/staff/{staffId}", { params: { path: { orgId, staffId } } }),
  );
  const locations = unwrap(
    await api.GET("/v1/orgs/{orgId}/locations", {
      params: { path: { orgId }, query: { limit: 100 } },
    }),
  );
  const pattern = unwrap(
    await api.GET("/v1/orgs/{orgId}/staff/{staffId}/working-pattern", {
      params: { path: { orgId, staffId }, query: { date: nextMonday() } },
    }),
  );
  const services = unwrap(
    await api.GET("/v1/orgs/{orgId}/services", {
      params: { path: { orgId }, query: { limit: 100 } },
    }),
  );
  const days = [1, 2, 3, 4, 5, 6, 7].map((day) => ({
    day,
    label: t(`portal.weekday.${day}` as "portal.weekday.1"),
    intervals: pattern.entries
      .filter((e) => e.isoWeekday === day && (e.week ?? 1) === 1)
      .map((e) => ({ startsAt: e.startsAt, endsAt: e.endsAt })),
  }));
  return (
    <>
      <Link href={`/${language}/business/o/${orgId}/team`} className={textButtonClass}>
        ‹ {t("catalogue.staff.back")}
      </Link>
      <h1 className="bv-type-display text-balance">{staff.displayName}</h1>
      <ProfileForm
        language={language}
        orgId={orgId}
        staffId={staffId}
        values={{
          displayName: staff.displayName,
          jobTitle: staff.jobTitle ?? "",
          phone: staff.phone ?? "",
          email: staff.email ?? "",
          bookableOnline: staff.bookableOnline,
          locationIds: staff.locationIds,
          serviceIds: staff.serviceIds,
        }}
        locations={locations.items.map((l) => ({ id: l.id, label: l.name }))}
        services={services.items
          .filter((s) => s.status === "ACTIVE")
          .map((s) => ({ id: s.id, label: localized(s.name, language) }))}
      />
      <h2 className="font-semibold">{t("portal.hours.title")}</h2>
      <HoursForm
        language={language}
        orgId={orgId}
        staffId={staffId}
        effectiveFrom={nextMonday()}
        locations={locations.items
          .filter((l) => staff.locationIds.includes(l.id))
          .map((l) => ({ id: l.id, label: l.name }))}
        days={days}
        labels={{
          from: t("portal.hours.from"),
          dayOff: t("portal.hours.dayOff"),
          save: t("portal.hours.save"),
          location: t("portal.service.locations"),
        }}
      />
    </>
  );
}
