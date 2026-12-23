import { Fragment } from "react";
import { Cell, Empty, PageTitle, Table } from "@/components/ops/ui";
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
        <Table head={["Market", "When", "How much of the fee goes back"]}>
          {markets.flatMap((market) =>
            policies
              .filter((p) => p.marketCode === market)
              .map((p) => (
                <Fragment key={`${market}-${p.cause}`}>
                  <tr>
                    <Cell>{market}</Cell>
                    <Cell>
                      <span className="text-fg-muted">{causeText[p.cause] ?? p.cause}</span>
                    </Cell>
                    <Cell>
                      <span className="text-fg-muted">
                        {p.returnedBps === 10_000
                          ? "All of it goes back"
                          : p.returnedBps === 0
                            ? "Beavent keeps it"
                            : `${p.returnedBps / 100} % goes back`}
                      </span>
                    </Cell>
                  </tr>
                  {acting && (
                    <tr>
                      <td colSpan={3} className="px-4 pb-4">
                        <details>
                          <summary className="bv-type-label-strong cursor-pointer text-primary">
                            Change
                          </summary>
                          <div className="mt-3 max-w-xl rounded-xl border border-border bg-surface-raised p-6">
                            <PolicyForm
                              marketCode={market}
                              cause={p.cause}
                              percent={p.returnedBps / 100}
                            />
                          </div>
                        </details>
                      </td>
                    </tr>
                  )}
                </Fragment>
              )),
          )}
        </Table>
      )}
    </>
  );
}
