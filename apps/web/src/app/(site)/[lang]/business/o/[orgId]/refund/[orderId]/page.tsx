import Link from "next/link";
import { Section, formatPrice, listClass } from "@/components/business/ui";
import { portalApi, unwrap } from "@/lib/business/session";
import { routeLanguage, translator } from "@/lib/i18n";
import type { MessageKey } from "@beavent/i18n";
import { RefundForm } from "./RefundForm";
import { refundNoteText } from "./note";

/** Giving money back for a sale (plan 5.1): items or an amount, why, and where the money goes. */
export default async function RefundPage({
  params,
}: PageProps<"/[lang]/business/o/[orgId]/refund/[orderId]">) {
  const { lang, orgId, orderId } = await params;
  const language = routeLanguage(lang);
  const t = translator(language);
  const refundable = unwrap(
    await (
      await portalApi(language)
    ).GET("/v1/orgs/{orgId}/orders/{orderId}/refundable", {
      params: { path: { orgId, orderId } },
    }),
  );
  const money = (minor: number) => formatPrice(minor, refundable.currency, language);
  const base = `/${language}/business/o/${orgId}`;
  const noteText = refundNoteText(t, refundable.refundableNote);
  return (
    <>
      <h1 className="bv-type-display text-balance">{t("refund.title")}</h1>
      <p className="bv-type-body max-w-2xl text-fg-muted">{t("refund.intro")}</p>
      <p className="bv-type-body text-fg-muted">
        {t("refund.sale", { number: refundable.number })} ·{" "}
        {t("refund.summary", {
          paid: money(refundable.paidMinor),
          refunded: money(refundable.refundedMinor),
          left: money(refundable.refundableMinor),
        })}
      </p>

      {noteText ? (
        <p role="note" className="bv-type-body max-w-2xl">
          {noteText}
        </p>
      ) : null}

      {refundable.refundableMinor > 0 ? (
        <RefundForm language={language} orgId={orgId} refundable={refundable} />
      ) : (
        <p role="status" className="bv-type-body">
          {t("refund.nothing")}
        </p>
      )}

      {refundable.refunds.length > 0 ? (
        <Section title={t("refund.past")}>
          <ul className={listClass}>
            {refundable.refunds.map((r) => (
              <li key={r.id} className="flex min-h-12 items-center justify-between gap-4 px-3 py-2">
                <span className="flex flex-col">
                  <span className="bv-type-body">
                    {t(`refund.method.${r.method}` as MessageKey)}
                  </span>
                  <span className="bv-type-caption text-fg-muted">
                    {t(`refund.status.${r.status}` as MessageKey)} ·{" "}
                    {t(`refund.reason.${r.reason}` as MessageKey)}
                  </span>
                </span>
                <span className="bv-type-body tabular-nums">{money(r.amountMinor)}</span>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      <Link
        href={`${base}/receipts/${orderId}`}
        className="bv-type-label inline-flex min-h-11 items-center self-start font-semibold text-primary underline underline-offset-4"
      >
        {t("refund.back")}
      </Link>
    </>
  );
}
