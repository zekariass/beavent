import { notFound } from "next/navigation";
import { formatDualDate, defaultDisplayPreferences, formatDualTime } from "@beavent/calendar";
import { calendarLanguage, dualInline } from "@beavent/venue";
import { routeLanguage, translator } from "@/lib/i18n";
import { portalApi, unwrap } from "@/lib/business/session";
import { Section, formatPrice } from "@/components/business/ui";
import { CampaignActions } from "../CampaignActions";
import { CampaignForm } from "../CampaignForm";
import { Conversions } from "../Conversions";

/** A campaign: the draft form while it is a draft; its message, state and results once it is on its way. */
export default async function CampaignPage({
  params,
}: PageProps<"/[lang]/business/o/[orgId]/marketing/[campaignId]">) {
  const { lang, orgId, campaignId } = await params;
  const language = routeLanguage(lang);
  const t = translator(language);
  const api = await portalApi(language);
  const { data: campaign, response } = await api.GET(
    "/v1/orgs/{orgId}/marketing/campaigns/{campaignId}",
    { params: { path: { orgId, campaignId } } },
  );
  if (response.status === 404) notFound();
  if (!campaign) unwrap({ data: campaign, response });
  const c = campaign!;
  const [locations, segments] = await Promise.all([
    api.GET("/v1/orgs/{orgId}/locations", { params: { path: { orgId } } }).then(unwrap),
    api.GET("/v1/orgs/{orgId}/marketing/segments", { params: { path: { orgId } } }).then(unwrap),
  ]);
  const places = locations.items.map((l) => ({ id: l.id, name: l.name }));
  const segment = segments.items.find((s) => s.id === c.segmentId);
  const previews = unwrap(
    await api.GET("/v1/orgs/{orgId}/marketing/campaigns/{campaignId}/preview", {
      params: { path: { orgId, campaignId } },
    }),
  ).items;
  const prefs = defaultDisplayPreferences(calendarLanguage(language));
  const when = (instant?: string) =>
    instant
      ? `${dualInline(formatDualDate(instant, prefs, { year: false }))}, ${dualInline(formatDualTime(instant, prefs))}`
      : "";
  const money = (minor: number) => formatPrice(minor, c.stats.costCurrency, language);
  const channelName = (channel: string) =>
    t(`portal.marketing.channel.${channel}` as "portal.marketing.channel.SMS");
  const stats = [
    ["recipients", c.stats.recipients],
    ["sent", c.stats.sent],
    ["failed", c.stats.failed],
    ["suppressed", c.stats.suppressed],
    ["clicks", c.stats.clicks],
  ] as const;
  return (
    <>
      <h1 className="bv-type-display text-balance">{c.name}</h1>
      <p className="bv-type-label text-fg-muted">
        {t(`portal.marketing.status.${c.status}` as "portal.marketing.status.DRAFT")}
        {c.scheduledAt ? ` · ${when(c.scheduledAt)}` : ""}
      </p>
      <CampaignActions
        language={language}
        orgId={orgId}
        campaignId={c.id}
        status={c.status}
        channels={c.channels}
      />

      {c.status === "DRAFT" ? (
        <CampaignForm
          language={language}
          orgId={orgId}
          campaignId={c.id}
          places={places}
          segments={segments.items.map((s) => ({ id: s.id, name: s.name }))}
          initial={{
            name: c.name,
            audience: c.audience,
            days: c.days,
            locationId: c.locationId,
            segmentId: c.segmentId,
            en: c.texts.en ?? "",
            am: c.texts.am ?? "",
            channels: c.channels,
            subjectEn: c.subjects.en ?? "",
            subjectAm: c.subjects.am ?? "",
          }}
        />
      ) : (
        <p className="bv-type-body text-fg-muted">
          {t(`portal.marketing.audience.${c.audience}`)}
          {segment ? ` · ${t("portal.marketing.segment.named", { name: segment.name })}` : ""}
        </p>
      )}

      {c.stats.recipients > 0 ? (
        <Section title={t("portal.marketing.results")}>
          <dl className="grid max-w-xl grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-3">
            {stats.map(([key, value]) => (
              <div key={key} className="flex flex-col">
                <dt className="bv-type-caption text-fg-muted">
                  {t(`portal.marketing.stat.${key}`)}
                </dt>
                <dd className="bv-type-title2">{value}</dd>
              </div>
            ))}
          </dl>
          <Conversions
            language={language}
            conversions={c.stats.conversions}
            revenueMinor={c.stats.revenueMinor}
            grossRevenueMinor={c.stats.grossRevenueMinor}
            refundedMinor={c.stats.refundedMinor}
            currency={c.stats.revenueCurrency}
            receivedConversions={c.stats.receivedConversions}
            receivedRevenueMinor={c.stats.receivedRevenueMinor}
            receivedGrossRevenueMinor={c.stats.receivedGrossRevenueMinor}
          />
          {c.stats.byChannel.length > 1 ? (
            <ul className="flex max-w-xl flex-col divide-y divide-border">
              {c.stats.byChannel.map((ch) => (
                <li
                  key={ch.channel}
                  className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2"
                >
                  <span className="bv-type-body font-semibold">{channelName(ch.channel)}</span>
                  <span className="flex flex-col gap-1 sm:items-end">
                    <span className="bv-type-caption text-fg-muted">
                      {t("portal.marketing.channelLine", {
                        sent: ch.sent,
                        total: ch.recipients,
                        clicks: ch.clicks,
                        cost: money(ch.costMinor),
                      })}
                    </span>
                    <span className="bv-type-caption text-fg-muted">
                      {t("portal.marketing.conv.channelLine", {
                        count: ch.conversions,
                        revenue: formatPrice(ch.revenueMinor, c.stats.revenueCurrency, language),
                      })}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          <p className="bv-type-caption text-fg-muted">
            {t("portal.marketing.cost", { cost: money(c.stats.costMinor) })}
            {c.stats.capped > 0
              ? ` ${t("portal.marketing.capped", { count: c.stats.capped })}`
              : ""}
          </p>
        </Section>
      ) : null}

      <Section title={t("portal.marketing.preview")}>
        <ul className="flex max-w-xl flex-col gap-4">
          {previews.map((p) => (
            <li key={`${p.channel}-${p.language}`} className="flex flex-col gap-1">
              <p className="bv-type-label text-fg-muted">
                {channelName(p.channel)} · {p.language === "am" ? "አማርኛ" : "English"}
              </p>
              <p className="bv-type-body rounded-lg bg-surface px-4 py-3 whitespace-pre-line break-words">
                {p.subject ? <span className="mb-1 block font-semibold">{p.subject}</span> : null}
                {p.text}
              </p>
              <p className="bv-type-caption text-fg-muted">
                {p.channel === "SMS"
                  ? t("portal.marketing.chars", { count: p.characters, parts: p.segments })
                  : t("portal.marketing.charsOnly", { count: p.characters })}
              </p>
            </li>
          ))}
        </ul>
      </Section>
    </>
  );
}
