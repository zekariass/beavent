import Link from "next/link";
import { connection } from "next/server";
import { defaultDisplayPreferences, formatDualDate, formatDualTime } from "@beavent/calendar";
import { dualInline } from "@beavent/venue";
import {
  Notice,
  PageHeader,
  chipLinkClass,
  secondaryButtonLargeClass,
} from "@/components/business/ui";
import { routeLanguage, translator } from "@/lib/i18n";
import { portalApi, unwrap } from "@/lib/business/session";
import { DoorDevices, type DeviceRow } from "./DoorDevices";
import { DoorStaff, type AssignmentRow } from "./DoorStaff";
/** Read once per request, outside the component. */
const nowMs = () => Date.now();

/** Door devices and staff (W-BC-26): pick an event and a date, pair phones for scanning, and choose who works the door. */
export default async function DoorPage({
  params,
  searchParams,
}: PageProps<"/[lang]/business/o/[orgId]/door">) {
  await connection();
  const { lang, orgId } = await params;
  const { event: eventParam, date: dateParam } = (await searchParams) as {
    event?: string;
    date?: string;
  };
  const language = routeLanguage(lang);
  const t = translator(language);
  const api = await portalApi(language);
  const doorEvents = unwrap(
    await api.GET("/v1/orgs/{orgId}/door-events", {
      params: { path: { orgId }, query: { limit: 50 } },
    }),
  ).items;
  const base = `/${language}/business/o/${orgId}/door`;
  const header = <PageHeader title={t("doorStaff.title")} subtitle={t("doorStaff.subtitle")} />;

  const event = doorEvents.find((e) => e.id === eventParam) ?? doorEvents[0];
  if (!event) {
    return (
      <>
        {header}
        <div className="flex flex-col items-start gap-4">
          <div className="flex flex-col gap-1">
            <h2 className="bv-type-title2">{t("doorStaff.empty.title")}</h2>
            <p className="bv-type-body max-w-xl text-fg-muted">{t("doorStaff.empty.body")}</p>
          </div>
          <Link
            href={`/${language}/business/o/${orgId}/events`}
            className={secondaryButtonLargeClass}
          >
            {t("doorStaff.empty.cta")}
          </Link>
        </div>
      </>
    );
  }

  const timezone = event.timezone ?? "Africa/Addis_Ababa";
  const prefs = defaultDisplayPreferences(language, timezone);
  const dateText = (iso: string) =>
    dualInline(formatDualDate(iso, prefs, { weekday: true, year: false }));
  const dates = event.dates;
  const many = dates.length > 1;
  // Several dates: one at a time (the next one first), or every date together.
  const chosen = many
    ? dateParam === "all"
      ? null
      : (dates.find((d) => d.occurrenceId === dateParam) ?? dates[0] ?? null)
    : null;
  const dateLabel = chosen
    ? dateText(chosen.startsAt)
    : dates[0] && !many
      ? dateText(dates[0].startsAt)
      : null;
  const occurrenceId = chosen?.occurrenceId ?? null;
  const canManage = event.permissions.includes("events.manage");

  const [devicesResult, staffResult, membersResult] = await Promise.all([
    api.GET("/v1/orgs/{orgId}/events/{eventId}/devices", {
      params: { path: { orgId, eventId: event.id } },
    }),
    canManage
      ? api.GET("/v1/orgs/{orgId}/events/{eventId}/staff", {
          params: { path: { orgId, eventId: event.id } },
        })
      : null,
    canManage
      ? api.GET("/v1/orgs/{orgId}/members", { params: { path: { orgId }, query: { limit: 100 } } })
      : null,
  ]);
  const dateOf = new Map(dates.map((d) => [d.occurrenceId, dateText(d.startsAt)]));
  const now = nowMs();
  const lastSeen = (iso?: string) => {
    if (!iso) return t("doorStaff.lastSeen.never");
    const minutes = Math.round((now - new Date(iso).getTime()) / 60000);
    if (minutes < 2) return t("doorStaff.lastSeen.now");
    if (minutes < 60) return t("doorStaff.lastSeen.minutes", { minutes });
    return `${dateText(iso)} · ${dualInline(formatDualTime(iso, prefs))}`;
  };
  const devices: DeviceRow[] = unwrap(devicesResult)
    .items.filter((d) => !occurrenceId || !d.occurrenceId || d.occurrenceId === occurrenceId)
    .sort((a, b) => Number(a.status === "REVOKED") - Number(b.status === "REVOKED"))
    .map((d) => ({
      id: d.id,
      gate: d.gateName ?? d.name,
      who: d.staffName ?? "",
      status: d.status,
      lastSeen: lastSeen(d.lastSeenAt),
      dateLabel: d.occurrenceId && !occurrenceId ? dateOf.get(d.occurrenceId) : undefined,
    }));
  const assignments: AssignmentRow[] = (staffResult?.data?.items ?? [])
    .filter((a) => a.active || !a.validUntil)
    .filter((a) => !occurrenceId || !a.occurrenceId || a.occurrenceId === occurrenceId)
    .map((a) => ({
      id: a.id,
      name: a.name,
      role: a.role,
      dateLabel: a.occurrenceId && !occurrenceId ? dateOf.get(a.occurrenceId) : undefined,
    }));
  const assigned = new Set((staffResult?.data?.items ?? []).map((a) => a.memberId));
  const members = (membersResult?.data?.items ?? [])
    .filter((m) => m.status === "ACTIVE" && !assigned.has(m.id))
    .map((m) => ({ id: m.id, name: m.displayName }));

  return (
    <>
      {header}
      {doorEvents.length > 1 ? (
        <nav aria-label={t("doorStaff.event")} className="flex flex-wrap gap-2">
          {doorEvents.map((e) => (
            <Link
              key={e.id}
              href={`${base}?event=${e.id}`}
              aria-current={e.id === event.id ? "true" : undefined}
              className={chipLinkClass(e.id === event.id)}
            >
              {e.title ?? t("doorStaff.event")}
            </Link>
          ))}
        </nav>
      ) : (
        <h2 className="bv-type-title2">{event.title}</h2>
      )}
      {many ? (
        <nav aria-label={t("doorStaff.date")} className="flex flex-wrap gap-2">
          {dates.map((d) => (
            <Link
              key={d.occurrenceId}
              href={`${base}?event=${event.id}&date=${d.occurrenceId}`}
              aria-current={d.occurrenceId === occurrenceId ? "true" : undefined}
              className={chipLinkClass(d.occurrenceId === occurrenceId)}
            >
              {dateText(d.startsAt)}
            </Link>
          ))}
          <Link
            href={`${base}?event=${event.id}&date=all`}
            aria-current={occurrenceId ? undefined : "true"}
            className={chipLinkClass(!occurrenceId)}
          >
            {t("doorStaff.allDates")}
          </Link>
        </nav>
      ) : null}
      {canManage ? null : <Notice>{t("doorStaff.noAccess")}</Notice>}
      <DoorDevices
        language={language}
        orgId={orgId}
        eventId={event.id}
        occurrenceId={occurrenceId}
        dateLabel={dateLabel}
        timezone={timezone}
        canManage={canManage}
        devices={devices}
      />
      <DoorStaff
        language={language}
        orgId={orgId}
        eventId={event.id}
        occurrenceId={occurrenceId}
        dateLabel={dateLabel}
        canManage={canManage}
        assignments={assignments}
        members={members}
      />
    </>
  );
}
