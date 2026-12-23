import Link from "next/link";
import { routeLanguage, translator } from "@/lib/i18n";
import { portalApi, unwrap } from "@/lib/business/session";
import { PageHeader, Section, formatPrice, listClass } from "@/components/business/ui";
import { Conversions } from "../Conversions";
import { AutomationForm } from "./AutomationForm";

/** Automatic messages: book again after a visit, win-back, birthday. Off until turned on (plan 8.5). */
export default async function AutomationsPage({
  params,
}: PageProps<"/[lang]/business/o/[orgId]/marketing/automations">) {
  const { lang, orgId } = await params;
  const language = routeLanguage(lang);
  const t = translator(language);
  const api = await portalApi(language);
  const automations = unwrap(
    await api.GET("/v1/orgs/{orgId}/marketing/automations", { params: { path: { orgId } } }),
  ).items;
  const segments = unwrap(
    await api.GET("/v1/orgs/{orgId}/marketing/segments", { params: { path: { orgId } } }),
  ).items.map((s) => ({ id: s.id, name: s.name }));
  const recent = await Promise.all(
    automations.map(async (a) => ({
      trigger: a.trigger,
      items: await api
        .GET("/v1/orgs/{orgId}/marketing/automations/{trigger}/messages", {
          params: { path: { orgId, trigger: a.trigger }, query: { limit: 8 } },
        })
        .then((r) => r.data?.items ?? []),
    })),
  );
  const status = (s: string) =>
    s.startsWith("SUPPRESSED")
      ? t("portal.marketing.stat.suppressed")
      : s === "SENT" || s === "DELIVERED"
        ? t("portal.marketing.stat.sent")
        : s === "FAILED"
          ? t("portal.marketing.stat.failed")
          : t("portal.marketing.stat.recipients");
  return (
    <>
      <PageHeader
        back={
          <Link
            href={`/${language}/business/o/${orgId}/marketing`}
            className="bv-type-label text-fg-muted hover:text-fg"
          >
            ‹ {t("portal.marketing.title")}
          </Link>
        }
        title={t("portal.marketing.automations")}
        subtitle={t("portal.marketing.auto.intro")}
      />
      {automations.map((a) => {
        const label = (suffix: string) => `portal.marketing.auto.${a.trigger}${suffix}` as never;
        const items = recent.find((r) => r.trigger === a.trigger)?.items ?? [];
        return (
          <Section key={a.trigger} title={t(label(""))}>
            <p className="bv-type-body max-w-2xl text-fg-muted">{t(label(".desc"))}</p>
            <AutomationForm language={language} orgId={orgId} automation={a} segments={segments} />
            {a.report.queued > 0 ? (
              <p className="bv-type-caption text-fg-muted">
                {t("portal.marketing.auto.report", {
                  queued: a.report.queued,
                  sent: a.report.sent,
                  clicks: a.report.clicks,
                  cost: formatPrice(a.report.costMinor, a.report.costCurrency, language),
                })}
              </p>
            ) : null}
            {a.report.queued > 0 ? (
              <Conversions
                language={language}
                conversions={a.report.conversions}
                revenueMinor={a.report.revenueMinor}
                grossRevenueMinor={a.report.grossRevenueMinor}
                refundedMinor={a.report.refundedMinor}
                currency={a.report.revenueCurrency}
                receivedConversions={a.report.receivedConversions}
                receivedRevenueMinor={a.report.receivedRevenueMinor}
                receivedGrossRevenueMinor={a.report.receivedGrossRevenueMinor}
              />
            ) : null}
            <h3 className="bv-type-label">{t("portal.marketing.auto.recent")}</h3>
            {items.length === 0 ? (
              <p className="bv-type-body text-fg-muted">{t("portal.marketing.auto.none")}</p>
            ) : (
              <ul className={listClass}>
                {items.map((m, i) => (
                  <li
                    key={`${m.customerId}-${i}`}
                    className="flex flex-wrap items-baseline justify-between gap-2 px-3 py-3"
                  >
                    <span className="bv-type-body">{m.client}</span>
                    <span className="bv-type-caption text-fg-muted">
                      {t(`portal.marketing.channel.${m.channel}` as "portal.marketing.channel.SMS")}
                      {" · "}
                      {status(m.status)}
                      {m.clicked ? ` · ${t("portal.marketing.stat.clicks")}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        );
      })}
    </>
  );
}
