import { localized } from "@beavent/i18n";
import type { Language } from "@beavent/i18n";
import type { Schemas } from "@beavent/api-client";
import { formatPrice } from "@/components/business/ui";
import { translator } from "@/lib/i18n";
import { whenText } from "../when";

type Sales = Schemas["SalesReport"];
type Money = Schemas["SalesMoney"];

/** A figure and its name, in a row with a divider (DD9: rows, not cards). */
function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex min-h-11 items-baseline justify-between gap-4 px-3 py-2">
      <dt className={strong ? "bv-type-body font-semibold" : "bv-type-body text-fg-muted"}>
        {label}
      </dt>
      <dd className={`${strong ? "bv-type-body font-semibold" : "bv-type-body"} tabular-nums`}>
        {value}
      </dd>
    </div>
  );
}

function MoneyRows({
  money,
  currency,
  language,
}: {
  money: Money;
  currency: string;
  language: Language;
}) {
  const t = translator(language);
  const price = (minor: number) => formatPrice(minor, currency, language);
  return (
    <dl className="divide-y divide-border border-y border-border">
      <Row label={t("events.ops.sales.gross")} value={price(money.grossMinor)} />
      <Row label={t("events.ops.sales.refunded")} value={price(money.refundedMinor)} />
      <Row label={t("events.ops.sales.tax")} value={price(money.taxMinor)} />
      {money.buyerFeesMinor > 0 ? (
        <Row label={t("events.ops.sales.buyerFees")} value={price(money.buyerFeesMinor)} />
      ) : null}
      {money.sellerFeesMinor > 0 ? (
        <Row label={t("events.ops.sales.sellerFees")} value={price(money.sellerFeesMinor)} />
      ) : null}
      <Row label={t("events.ops.sales.net")} value={price(money.netMinor)} strong />
    </dl>
  );
}

/**
 * The limit on online ticket sales before the organizer's first event has taken place (docs/04 §3): said once the
 * organizer can see it, and said plainly when it has been reached and buyers are told sales are paused.
 */
export function SalesCapNotice({
  cap,
  currency,
  language,
}: {
  cap: Schemas["SalesCap"];
  currency: string;
  language: Language;
}) {
  const t = translator(language);
  const price = (minor: number) => formatPrice(minor, currency, language);
  return (
    <div
      role={cap.reached ? "alert" : "status"}
      className={`flex max-w-2xl flex-col gap-1 border-s-4 ps-4 ${cap.reached ? "border-danger" : "border-primary"}`}
    >
      <p className="bv-type-body font-semibold">
        {t(cap.reached ? "events.cap.reached.title" : "events.cap.title")}
      </p>
      <p className="bv-type-body">
        {t(cap.reached ? "events.cap.reached.body" : "events.cap.body", {
          cap: price(cap.capMinor),
          sold: price(cap.soldMinor),
        })}
      </p>
      <p className="bv-type-caption text-fg-muted">{t("events.cap.raise")}</p>
    </div>
  );
}

/** How the event is selling: the money, then each date with its ticket types. */
export function SalesPanel({
  sales,
  language,
  zone,
}: {
  sales: Sales;
  language: Language;
  zone: string;
}) {
  const t = translator(language);
  const cap = sales.salesCap ? (
    <SalesCapNotice cap={sales.salesCap} currency={sales.currency} language={language} />
  ) : null;
  if (sales.ticketsSold === 0 && sales.money.grossMinor === 0 && sales.orders === 0) {
    return (
      <div className="flex max-w-2xl flex-col gap-6">
        {cap}
        <div className="flex flex-col gap-2">
          <h2 className="bv-type-title2">{t("events.ops.sales.empty.title")}</h2>
          <p className="bv-type-body text-fg-muted">{t("events.ops.sales.empty.body")}</p>
        </div>
      </div>
    );
  }
  return (
    <div className="flex max-w-3xl flex-col gap-8">
      {cap}
      <p className="bv-type-body">
        {t("events.ops.sales.summary", {
          sold: sales.ticketsSold,
          orders: sales.orders,
          inside: sales.checkedIn,
        })}
      </p>
      <section className="flex flex-col gap-3">
        <h2 className="bv-type-title2">{t("events.ops.sales.money")}</h2>
        <MoneyRows money={sales.money} currency={sales.currency} language={language} />
        <p className="bv-type-caption text-fg-muted">{t("events.ops.sales.note")}</p>
      </section>
      <section className="flex flex-col gap-6">
        <h2 className="bv-type-title2">{t("events.ops.sales.byDate")}</h2>
        {sales.dates.map((d) => (
          <div key={d.occurrenceId} className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <h3 className="bv-type-body font-semibold">
                {whenText(d.startsAt, d.timezone || zone, language)}
                {d.slotLabel ? ` · ${d.slotLabel}` : ""}
              </h3>
              <p className="bv-type-caption text-fg-muted tabular-nums">
                {t("events.ops.sales.sold")}: {d.sold}
                {" · "}
                {t("events.ops.sales.left")}:{" "}
                {d.remaining === undefined ? t("events.ops.sales.noLimit") : d.remaining}
                {" · "}
                {t("events.ops.sales.inside")}: {d.checkedIn}
                {d.status === "CANCELLED" ? ` · ${t("portal.events.status.CANCELLED")}` : ""}
              </p>
            </div>
            <ul className="divide-y divide-border border-y border-border">
              {d.types.map((x) => (
                <li key={x.ticketTypeId} className="flex flex-col gap-1 px-3 py-3">
                  <span className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="bv-type-body font-semibold">
                      {localized(x.name, language)}
                    </span>
                    <span className="bv-type-body tabular-nums">
                      {formatPrice(x.grossMinor, sales.currency, language)}
                    </span>
                  </span>
                  <span className="bv-type-caption text-fg-muted tabular-nums">
                    {t("events.ops.sales.sold")}: {x.sold}
                    {x.quantity === undefined ? "" : ` / ${x.quantity}`}
                    {" · "}
                    {t("events.ops.sales.left")}:{" "}
                    {x.remaining === undefined ? t("events.ops.sales.noLimit") : x.remaining}
                    {x.reserved > 0 ? ` · ${t("events.ops.sales.reserved")}: ${x.reserved}` : ""}
                    {x.held > 0 ? ` · ${t("events.ops.sales.held")}: ${x.held}` : ""}
                    {x.takenBack > 0 ? ` · ${t("events.ops.sales.takenBack")}: ${x.takenBack}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>
    </div>
  );
}
