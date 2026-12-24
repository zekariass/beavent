import Link from "next/link";
import { todayIn } from "@beavent/venue";
import {
  PageHeader,
  StatusLabel,
  listClass,
  textButtonClass,
  type StatusTone,
} from "@/components/business/ui";
import { dayOf } from "@/components/business/when";
import { addDays, ZONE } from "@/lib/business/zone";
import { routeLanguage, translator } from "@/lib/i18n";
import { portalApi, unwrap } from "@/lib/business/session";
import { AddTimeOffForm, TimeOffActions } from "./Forms";

const TONES: Record<string, StatusTone> = {
  REQUESTED: "warning",
  APPROVED: "success",
  REJECTED: "danger",
  CANCELLED: "neutral",
};

export default async function TimeOffPage({
  params,
}: PageProps<"/[lang]/business/o/[orgId]/rota/time-off">) {
  const { lang, orgId } = await params;
  const language = routeLanguage(lang);
  const t = translator(language);
  const api = await portalApi(language);
  const today = todayIn(ZONE);
  const [staff, off] = await Promise.all([
    api.GET("/v1/orgs/{orgId}/staff", { params: { path: { orgId } } }).then(unwrap),
    api
      .GET("/v1/orgs/{orgId}/time-off", {
        params: { path: { orgId }, query: { from: addDays(today, -30), to: addDays(today, 90) } },
      })
      .then(unwrap),
  ]);
  const names = new Map(staff.items.map((s) => [s.id, s.displayName]));
  const items = off.items.toSorted((a, b) => a.startsAt.localeCompare(b.startsAt));
  return (
    <>
      <PageHeader
        back={
          <Link href={`/${language}/business/o/${orgId}/rota`} className={textButtonClass}>
            ‹ {t("portal.rota.title")}
          </Link>
        }
        title={t("catalogue.timeOff.title")}
        subtitle={t("catalogue.timeOff.intro")}
      />
      <p className="bv-type-caption text-fg-muted">{t("catalogue.timeOff.range")}</p>
      {items.length === 0 ? (
        <p className="bv-type-body text-fg-muted">{t("catalogue.timeOff.none")}</p>
      ) : (
        <ul className={listClass}>
          {items.map((o) => {
            // The end is the start of the day after the last day off.
            const last = new Date(new Date(o.endsAt).getTime() - 1).toISOString();
            const first = dayOf(o.startsAt, ZONE, language);
            const through = dayOf(last, ZONE, language);
            const same = first.primary === through.primary;
            return (
              <li
                key={o.id}
                className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-3 py-3"
              >
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="bv-type-body">{names.get(o.staffId) ?? ""}</span>
                  <span className="bv-type-caption bv-numeric text-fg-muted">
                    {same ? first.primary : `${first.primary} – ${through.primary}`}
                    {" · "}
                    {t(`catalogue.timeOff.kind.${o.kind}` as "catalogue.timeOff.kind.OTHER")}
                  </span>
                  {o.reason ? (
                    <span className="bv-type-caption text-fg-muted">{o.reason}</span>
                  ) : null}
                  <StatusLabel tone={TONES[o.status] ?? "neutral"}>
                    {t(
                      `catalogue.timeOff.status.${o.status}` as "catalogue.timeOff.status.APPROVED",
                    )}
                  </StatusLabel>
                </span>
                <TimeOffActions
                  language={language}
                  orgId={orgId}
                  timeOffId={o.id}
                  status={o.status}
                />
              </li>
            );
          })}
        </ul>
      )}
      <AddTimeOffForm
        language={language}
        orgId={orgId}
        today={today}
        staff={staff.items.map((s) => ({ id: s.id, name: s.displayName }))}
      />
    </>
  );
}
