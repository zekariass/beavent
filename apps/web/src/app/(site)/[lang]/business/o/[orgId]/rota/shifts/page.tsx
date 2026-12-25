import Link from "next/link";
import { dualInline, todayIn } from "@beavent/venue";
import { PageHeader, listClass, textButtonClass } from "@/components/business/ui";
import { dayOf, visitWhen } from "@/components/business/when";
import { addDays, ZONE } from "@/lib/business/zone";
import { routeLanguage, translator } from "@/lib/i18n";
import { portalApi, unwrap } from "@/lib/business/session";
import { AddShiftForm, CancelShiftForm } from "./Forms";

/** The Monday of the week that holds `of` (an ISO date; today when missing or wrong). */
function monday(of: string | undefined, today: string): string {
  const day = of && /^\d{4}-\d{2}-\d{2}$/.test(of) ? of : today;
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay() || 7;
  return addDays(day, 1 - weekday);
}

export default async function ShiftsPage({
  params,
  searchParams,
}: PageProps<"/[lang]/business/o/[orgId]/rota/shifts">) {
  const { lang, orgId } = await params;
  const { week } = (await searchParams) as { week?: string };
  const language = routeLanguage(lang);
  const t = translator(language);
  const api = await portalApi(language);
  const today = todayIn(ZONE);
  const first = monday(week, today);
  const last = addDays(first, 6);
  const [staff, locations, shifts] = await Promise.all([
    api.GET("/v1/orgs/{orgId}/staff", { params: { path: { orgId } } }).then(unwrap),
    api
      .GET("/v1/orgs/{orgId}/locations", { params: { path: { orgId }, query: { limit: 100 } } })
      .then(unwrap),
    api
      .GET("/v1/orgs/{orgId}/shifts", {
        params: { path: { orgId }, query: { from: first, to: last } },
      })
      .then(unwrap),
  ]);
  const names = new Map(staff.items.map((s) => [s.id, s.displayName]));
  const places = new Map(locations.items.map((l) => [l.id, l.name]));
  const items = shifts.items
    .filter((s) => s.status === "PUBLISHED")
    .toSorted((a, b) => a.startsAt.localeCompare(b.startsAt));
  const base = `/${language}/business/o/${orgId}/rota/shifts`;
  const weekRange = `${dayOf(`${first}T09:00:00+03:00`, ZONE, language).primary} – ${dayOf(`${last}T09:00:00+03:00`, ZONE, language).primary}`;
  return (
    <>
      <PageHeader
        back={
          <Link href={`/${language}/business/o/${orgId}/rota`} className={textButtonClass}>
            ‹ {t("portal.rota.title")}
          </Link>
        }
        title={t("catalogue.shifts.title")}
        subtitle={t("catalogue.shifts.intro")}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href={`${base}?week=${addDays(first, -7)}`} className={textButtonClass}>
          ‹ {t("portal.rota.previous")}
        </Link>
        <p className="bv-type-title2 bv-numeric">{weekRange}</p>
        <Link href={`${base}?week=${addDays(first, 7)}`} className={textButtonClass}>
          {t("portal.rota.next")} ›
        </Link>
      </div>
      {items.length === 0 ? (
        <p className="bv-type-body text-fg-muted">{t("catalogue.shifts.none")}</p>
      ) : (
        <ul className={listClass}>
          {items.map((s) => {
            const when = visitWhen(s.startsAt, s.endsAt, ZONE, language);
            return (
              <li
                key={s.id}
                className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-3 py-3"
              >
                <span className="flex min-w-0 flex-col">
                  <span className="bv-type-body">{names.get(s.staffId) ?? ""}</span>
                  <span className="bv-type-caption bv-numeric text-fg-muted">
                    {dualInline(when.day)} · {when.time}
                    {locations.items.length > 1 ? ` · ${places.get(s.locationId) ?? ""}` : ""}
                  </span>
                  {s.note ? <span className="bv-type-caption text-fg-muted">{s.note}</span> : null}
                </span>
                <CancelShiftForm language={language} orgId={orgId} shiftId={s.id} />
              </li>
            );
          })}
        </ul>
      )}
      <AddShiftForm
        language={language}
        orgId={orgId}
        day={first <= today && today <= last ? today : first}
        staff={staff.items.map((s) => ({ id: s.id, name: s.displayName }))}
        locations={locations.items.map((l) => ({ id: l.id, name: l.name }))}
      />
    </>
  );
}
