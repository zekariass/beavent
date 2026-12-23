import { Empty, PageTitle } from "@/components/ops/ui";
import { ConfirmPanel } from "@/components/ops/ConfirmPanel";
import { hasStepUp, staffApi, unwrap } from "@/lib/ops/session";
import { PolicyForm } from "./PolicyForm";

const causeText: Record<string, string> = {
  BUSINESS_CANCELLED: "The business cancelled or declined a booking",
  CUSTOMER_CANCELLED: "The customer cancelled a booking",
  SERVICE_PROBLEM: "A problem with the service (the customer asked and the business agreed)",
  CUSTOMER_REQUEST: "The customer asked for money back, for another reason",
  GOODWILL: "The business gave money back as a gesture",
  CORRECTION:
    "A correction: a duplicate payment, a payment that could not be honoured, a no-show settlement",
};

export default async function FeePoliciesPage() {
  const api = await staffApi();
  const [list, me, confirmed] = await Promise.all([
    api.GET("/v1/admin/fee-refund-policies"),
    api.GET("/v1/admin/me"),
    hasStepUp(),
  ]);
  const policies = unwrap(list).items;
  const canAct = unwrap(me).permissions.includes("admin.billing.manage");
  const acting = confirmed && canAct;
  const markets = [...new Set(policies.map((p) => p.marketCode))];
  return (
    <>
      <PageTitle
        title="Fees on refunds"
        subtitle="When money goes back, how much of Beavent's own fee (and the VAT on it) goes back to the business, in proportion to the part refunded and the line it was charged on. A change applies to refunds made from then on."
      />
      {!confirmed && canAct && <ConfirmPanel what="change a policy" />}
      {markets.length === 0 ? (
        <Empty>No market has a policy.</Empty>
      ) : (
        markets.map((market) => (
          <section key={market} className="mb-8">
            <h2 className="bv-type-title2 mb-3">{market}</h2>
            <ul className="divide-y divide-border border-y border-border">
              {policies
                .filter((p) => p.marketCode === market)
                .map((p) => (
                  <li key={p.cause} className="flex flex-col gap-2 py-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <p>{causeText[p.cause] ?? p.cause}</p>
                      <p className="font-semibold">
                        {p.returnedBps === 10_000
                          ? "All of it goes back"
                          : p.returnedBps === 0
                            ? "Beavent keeps it"
                            : `${p.returnedBps / 100} % goes back`}
                      </p>
                    </div>
                    {acting && (
                      <details className="text-sm">
                        <summary className="cursor-pointer font-semibold text-primary">
                          Change
                        </summary>
                        <div className="mt-3 max-w-xl">
                          <PolicyForm
                            marketCode={market}
                            cause={p.cause}
                            percent={p.returnedBps / 100}
                          />
                        </div>
                      </details>
                    )}
                  </li>
                ))}
            </ul>
          </section>
        ))
      )}
    </>
  );
}
