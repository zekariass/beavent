import Link from "next/link";
import { defaultDisplayPreferences, formatDualDate } from "@beavent/calendar";
import { calendarLanguage } from "@beavent/venue";
import { routeLanguage, translator } from "@/lib/i18n";
import { portalApi, unwrap } from "@/lib/business/session";
import { Chevron, PageHeader, buttonClass, listClass } from "@/components/business/ui";
import { ruleCount } from "./rules";

/** Saved audiences: rules over the business's clients that narrow a campaign or an automation (plan 8.5). */
export default async function SegmentsPage({
  params,
}: PageProps<"/[lang]/business/o/[orgId]/marketing/segments">) {
  const { lang, orgId } = await params;
  const language = routeLanguage(lang);
  const t = translator(language);
  const api = await portalApi(language);
  const segments = unwrap(
    await api.GET("/v1/orgs/{orgId}/marketing/segments", { params: { path: { orgId } } }),
  ).items;
  const prefs = defaultDisplayPreferences(calendarLanguage(language));
  const base = `/${language}/business/o/${orgId}/marketing`;
  return (
    <>
      <PageHeader
        back={
          <Link href={base} className="bv-type-label text-fg-muted hover:text-fg">
            ‹ {t("portal.marketing.title")}
          </Link>
        }
        title={t("portal.marketing.segments")}
        subtitle={t("portal.marketing.segments.intro")}
        action={
          <Link href={`${base}/segments/new`} className={buttonClass}>
            {t("portal.marketing.segments.new")}
          </Link>
        }
      />
      {segments.length === 0 ? (
        <p className="bv-type-body text-fg-muted">{t("portal.marketing.segments.empty")}</p>
      ) : (
        <ul className={listClass}>
          {segments.map((s) => (
            <li key={s.id}>
              <Link
                href={`${base}/segments/${s.id}`}
                className="flex min-h-14 items-center justify-between gap-4 px-1 py-3 hover:bg-surface"
              >
                <span className="flex min-w-0 flex-col">
                  <span className="bv-type-body">{s.name}</span>
                  <span className="bv-type-caption text-fg-muted">
                    {t("portal.marketing.segments.rules", { count: ruleCount(s.rules) })}
                    {" · "}
                    {s.lastCount !== undefined && s.countedAt
                      ? t("portal.marketing.segments.counted", {
                          count: s.lastCount,
                          date: formatDualDate(s.countedAt, prefs, { year: false }).primary,
                        })
                      : t("portal.marketing.segments.notCounted")}
                  </span>
                </span>
                <Chevron />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
