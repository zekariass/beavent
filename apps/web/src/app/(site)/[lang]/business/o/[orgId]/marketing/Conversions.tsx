import type { Language } from "@beavent/i18n";
import { formatPrice } from "@/components/business/ui";
import { translator } from "@/lib/i18n";

/**
 * Bookings and ticket orders credited to a campaign's or an automation's messages (plan 8.5). The figure that counts
 * is by click; "also reached" is wider and less certain, so it sits beside it, smaller. Refunds and later
 * cancellations are not taken off, and the page says so.
 */
export function Conversions({
  language,
  conversions,
  revenueMinor,
  currency,
  receivedConversions,
  receivedRevenueMinor,
}: {
  language: Language;
  conversions: number;
  revenueMinor: number;
  currency: string;
  receivedConversions: number;
  receivedRevenueMinor: number;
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
        </div>
        <div className="flex flex-col">
          <dt className="bv-type-caption text-fg-muted">{t("portal.marketing.conv.reached")}</dt>
          <dd className="bv-type-body font-semibold">
            {t("portal.marketing.conv.count", { count: receivedConversions })}
          </dd>
          <dd className="bv-type-caption text-fg-muted">
            {formatPrice(receivedRevenueMinor, currency, language)}
          </dd>
        </div>
      </dl>
      <p className="bv-type-caption max-w-prose text-fg-muted">{t("portal.marketing.conv.note")}</p>
    </div>
  );
}
