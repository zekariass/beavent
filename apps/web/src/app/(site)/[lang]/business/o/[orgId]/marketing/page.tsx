import { defaultDisplayPreferences, formatDualDate } from "@beavent/calendar";
import { calendarLanguage, dualInline } from "@beavent/venue";
import Link from "next/link";
import { routeLanguage, translator } from "@/lib/i18n";
import { portalApi, unwrap } from "@/lib/business/session";
import {
  Chevron,
  PageHeader,
  Section,
  StatusLabel,
  buttonClass,
  listClass,
  tableHeadClass,
  tableWrapClass,
  type StatusTone,
} from "@/components/business/ui";
import { ruleCount } from "./segments/rules";
import { DeleteLink, NewLink } from "./LinkForms";

const campaignTone: Record<string, StatusTone> = {
  DRAFT: "neutral",
  SCHEDULED: "info",
  SENDING: "info",
  SENT: "success",
  CANCELLED: "neutral",
  FAILED: "danger",
};

/** Text message campaigns and counted links (plan 8.5). */
export default async function MarketingPage({
  params,
}: PageProps<"/[lang]/business/o/[orgId]/marketing">) {
  const { lang, orgId } = await params;
  const language = routeLanguage(lang);
  const t = translator(language);
  const api = await portalApi(language);
  const [campaigns, links, locations, automations, segments] = await Promise.all([
    api.GET("/v1/orgs/{orgId}/marketing/campaigns", { params: { path: { orgId } } }).then(unwrap),
    api.GET("/v1/orgs/{orgId}/marketing/links", { params: { path: { orgId } } }).then(unwrap),
    api.GET("/v1/orgs/{orgId}/locations", { params: { path: { orgId } } }).then(unwrap),
    api.GET("/v1/orgs/{orgId}/marketing/automations", { params: { path: { orgId } } }).then(unwrap),
    api.GET("/v1/orgs/{orgId}/marketing/segments", { params: { path: { orgId } } }).then(unwrap),
  ]);
  const prefs = defaultDisplayPreferences(calendarLanguage(language), "Africa/Addis_Ababa");
  const places = locations.items.map((l) => ({ id: l.id, name: l.name }));
  const base = `/${language}/business/o/${orgId}/marketing`;
  return (
    <>
      <PageHeader
        title={t("portal.marketing.title")}
        subtitle={t("portal.marketing.intro")}
        action={
          <Link href={`${base}/new`} className={buttonClass}>
            <svg
              aria-hidden
              viewBox="0 0 24 24"
              className="me-2 size-5 fill-none stroke-current stroke-2"
            >
              <path d="M12 5v14M5 12h14" strokeLinecap="round" />
            </svg>
            {t("portal.marketing.new")}
          </Link>
        }
      />

      <Section title={t("portal.marketing.campaigns")}>
        {campaigns.items.length === 0 ? (
          <p className="bv-type-body text-fg-muted">{t("portal.marketing.empty")}</p>
        ) : (
          <div className={tableWrapClass}>
            <div
              className={`${tableHeadClass} hidden grid-cols-[2fr_1.4fr_1fr_0.8fr_1fr] gap-4 px-4 py-3 md:grid`}
            >
              <span>{t("portal.marketing.colCampaign")}</span>
              <span>{t("portal.marketing.stat.sent")}</span>
              <span>{t("portal.marketing.stat.clicks")}</span>
              <span>{t("portal.marketing.stat.booked")}</span>
              <span>{t("portal.marketing.colStatus")}</span>
            </div>
            <ul className="divide-y divide-border">
              {campaigns.items.map((c) => (
                <li key={c.id}>
                  <Link
                    href={`${base}/${c.id}`}
                    className="grid min-h-14 items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-surface md:grid-cols-[2fr_1.4fr_1fr_0.8fr_1fr]"
                  >
                    <span className="flex min-w-0 flex-col">
                      <span className="bv-type-body font-semibold">{c.name}</span>
                      <span className="bv-type-caption text-fg-muted">
                        {t(`portal.marketing.audience.${c.audience}`)}
                        {" · "}
                        {c.channels
                          .map((ch) =>
                            t(`portal.marketing.channel.${ch}` as "portal.marketing.channel.SMS"),
                          )
                          .join(language === "am" ? "፣ " : ", ")}
                      </span>
                    </span>
                    <span className="bv-type-body text-fg-muted">
                      <span className="md:hidden">{t("portal.marketing.stat.sent")}: </span>
                      {c.stats.recipients > 0 ? c.stats.sent : "–"}
                      {c.sentAt
                        ? ` · ${dualInline(formatDualDate(new Date(c.sentAt), prefs, { year: false }))}`
                        : ""}
                    </span>
                    <span className="bv-type-body text-fg-muted">
                      <span className="md:hidden">{t("portal.marketing.stat.clicks")}: </span>
                      {c.stats.recipients > 0 ? c.stats.clicks : "–"}
                    </span>
                    <span className="bv-type-body text-fg-muted">
                      <span className="md:hidden">{t("portal.marketing.stat.booked")}: </span>
                      {c.stats.recipients > 0 ? c.stats.conversions : "–"}
                    </span>
                    <span>
                      <StatusLabel tone={campaignTone[c.status] ?? "neutral"}>
                        {t(
                          `portal.marketing.status.${c.status}` as "portal.marketing.status.DRAFT",
                        )}
                      </StatusLabel>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Section>

      <Section title={t("portal.marketing.automations")}>
        <p className="bv-type-caption text-fg-muted">{t("portal.marketing.auto.teaser")}</p>
        <ul className={listClass}>
          {automations.items.map((a) => (
            <li key={a.trigger}>
              <Link
                href={`${base}/automations`}
                className="flex min-h-14 items-center justify-between gap-4 px-1 py-3 hover:bg-surface"
              >
                <span className="flex min-w-0 flex-col">
                  <span className="bv-type-body">
                    {t(`portal.marketing.auto.${a.trigger}` as "portal.marketing.auto.REBOOK_DUE")}
                  </span>
                  <span className="bv-type-caption text-fg-muted">
                    {t(
                      `portal.marketing.auto.${a.trigger}.desc` as "portal.marketing.auto.REBOOK_DUE.desc",
                    )}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-3">
                  <StatusLabel tone={a.enabled ? "success" : "neutral"}>
                    {a.enabled ? t("portal.marketing.auto.on") : t("portal.marketing.auto.off")}
                  </StatusLabel>
                  <Chevron />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </Section>

      <Section title={t("portal.marketing.segments")}>
        <p className="bv-type-caption text-fg-muted">{t("portal.marketing.segments.teaser")}</p>
        <ul className={listClass}>
          {segments.items.map((sg) => (
            <li key={sg.id}>
              <Link
                href={`${base}/segments/${sg.id}`}
                className="flex min-h-14 items-center justify-between gap-4 px-1 py-3 hover:bg-surface"
              >
                <span className="flex min-w-0 flex-col">
                  <span className="bv-type-body">{sg.name}</span>
                  <span className="bv-type-caption text-fg-muted">
                    {t("portal.marketing.segments.rules", { count: ruleCount(sg.rules) })}
                    {sg.lastCount !== undefined
                      ? ` · ${t("portal.marketing.people", { count: sg.lastCount })}`
                      : ""}
                  </span>
                </span>
                <Chevron />
              </Link>
            </li>
          ))}
          <li>
            <Link
              href={`${base}/segments`}
              className="bv-type-label-strong flex min-h-14 items-center px-1 text-primary hover:underline"
            >
              {t("portal.marketing.segments.open")}
            </Link>
          </li>
        </ul>
      </Section>

      <Section title={t("portal.marketing.links")}>
        <p className="bv-type-body max-w-2xl text-fg-muted">{t("portal.marketing.links.intro")}</p>
        <NewLink language={language} orgId={orgId} places={places} />
        {links.items.length === 0 ? (
          <p className="bv-type-body text-fg-muted">{t("portal.marketing.links.empty")}</p>
        ) : (
          <ul className={listClass}>
            {links.items.map((l) => (
              <li
                key={l.id}
                className="flex flex-wrap items-center justify-between gap-3 px-3 py-3"
              >
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="bv-type-body font-semibold">{l.name}</span>
                  <span className="bv-type-label select-all break-all text-fg">{l.url}</span>
                  <span className="bv-type-caption text-fg-muted">
                    {t("portal.marketing.links.clicks", {
                      count: l.clicks,
                      week: l.clicksLast7Days,
                    })}
                  </span>
                </span>
                <DeleteLink language={language} orgId={orgId} linkId={l.id} />
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}
