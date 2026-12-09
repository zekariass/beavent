import type { Language } from "@beavent/i18n";
import { formatPrice } from "@/components/business/ui";
import { translator } from "@/lib/i18n";

/**
 * Bookings and ticket orders credited to a campaign's or an automation's messages (plan 8.5). The figure that counts
 * is by click; "also reached" is wider and less certain, so it sits beside it, smaller. The revenue is net of
 * refunds (a refunded order still counts); the gross and the refunded amount sit in a small line under it.
 */
export function Conversions({
  language,
  conversions,
  revenueMinor,
  grossRevenueMinor,
  refundedMinor,
  currency,
  receivedConversions,
  receivedRevenueMinor,
  receivedGrossRevenueMinor,
}: {
  language: Language;
  conversions: number;
  revenueMinor: number;
  grossRevenueMinor: number;
  refundedMinor: number;
  currency: string;
  receivedConversions: number;
  receivedRevenueMinor: number;
  receivedGrossRevenueMinor: number;
}) {
  const t = translator(language);
  return (
    <div className="flex max-w-xl flex-col gap-2">
      <h3 className="bv-type-label">{t("portal.marketing.conv.title")}</h3>
      <dl className="grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2">
        <div className="flex flex-col">
          <dt className="bv-type-caption text-fg-muted">{t("portal.marketing.conv.clicked")}</dt>
          <dd className="bv-type-title2">
            {t("portal.marketing.conv.count", { count: conversions })}
          </dd>
          <dd className="bv-type-body">{formatPrice(revenueMinor, currency, language)}</dd>
          {refundedMinor > 0 ? (
            <dd className="bv-type-caption text-fg-muted">
              {t("portal.marketing.conv.grossLine", {
                gross: formatPrice(grossRevenueMinor, currency, language),
                refunded: formatPrice(refundedMinor, currency, language),
              })}
            </dd>
          ) : null}
        </div>
        <div className="flex flex-col">
          <dt className="bv-type-caption text-fg-muted">{t("portal.marketing.conv.reached")}</dt>
          <dd className="bv-type-body font-semibold">
            {t("portal.marketing.conv.count", { count: receivedConversions })}
          </dd>
          <dd className="bv-type-caption text-fg-muted">
            {formatPrice(receivedRevenueMinor, currency, language)}
          </dd>
          {receivedGrossRevenueMinor !== receivedRevenueMinor ? (
            <dd className="bv-type-caption text-fg-muted">
              {t("portal.marketing.conv.grossOnly", {
                gross: formatPrice(receivedGrossRevenueMinor, currency, language),
              })}
            </dd>
          ) : null}
        </div>
      </dl>
      <p className="bv-type-caption max-w-prose text-fg-muted">
        {t("portal.marketing.conv.netNote")}
      </p>
    </div>
  );
}
