import type { MessageKey } from "@beavent/i18n";
import { Section, formatPrice, listClass } from "@/components/business/ui";
import { portalApi, unwrap } from "@/lib/business/session";
import { routeLanguage, translator } from "@/lib/i18n";
import { RequestRow } from "./RequestRow";

/** Customers' requests for money back (plan 5.2): those waiting for an answer, then the ones answered. */
export default async function RefundRequestsPage({
  params,
}: PageProps<"/[lang]/business/o/[orgId]/refund-requests">) {
  const { lang, orgId } = await params;
  const language = routeLanguage(lang);
  const t = translator(language);
  const api = await portalApi(language);
  const all = unwrap(
    await api.GET("/v1/orgs/{orgId}/refund-requests", {
      params: { path: { orgId }, query: { status: "ALL" } },
    }),
  ).items;
  const waiting = all.filter((r) => r.status === "PENDING").reverse();
  const answered = all.filter((r) => r.status !== "PENDING").slice(0, 20);
  return (
    <>
      <h1 className="bv-type-display text-balance">{t("refundRequests.title")}</h1>
      <p className="bv-type-body max-w-2xl text-fg-muted">{t("refundRequests.intro")}</p>

      {waiting.length === 0 ? (
        <p role="status" className="bv-type-body text-fg-muted">
          {t("refundRequests.empty")}
        </p>
      ) : (
        <ul className={listClass}>
          {waiting.map((r) => (
            <RequestRow key={r.id} language={language} orgId={orgId} item={r} />
          ))}
        </ul>
      )}

      {answered.length > 0 ? (
        <Section title={t("refundRequests.answered")}>
          <ul className={listClass}>
            {answered.map((r) => (
              <li key={r.id} className="flex min-h-12 items-center justify-between gap-4 px-3 py-2">
                <span className="flex flex-col">
                  <span className="bv-type-body">
                    {r.customerName ?? ""}
                    {r.reference ? <span className="text-fg-muted"> · {r.reference}</span> : null}
                  </span>
                  <span className="bv-type-caption text-fg-muted">
                    {t(`refundRequests.status.${r.status}` as MessageKey, {
                      amount: formatPrice(r.approvedMinor ?? 0, r.currency, language),
                    })}
                    {r.decisionNote ? ` · ${r.decisionNote}` : ""}
                  </span>
                </span>
                <span className="bv-type-body tabular-nums">
                  {formatPrice(r.requestedMinor, r.currency, language)}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </>
  );
}
