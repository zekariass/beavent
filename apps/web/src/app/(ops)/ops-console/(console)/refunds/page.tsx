import Link from "next/link";
import { Fragment } from "react";
import { formatDisplay, money } from "@beavent/money";
import {
  Badge,
  Cell,
  Empty,
  NextPage,
  PageTitle,
  Table,
  formatInstant,
  tabClass,
  withParams,
} from "@/components/ops/ui";
import { ConfirmPanel } from "@/components/ops/ConfirmPanel";
import { adminPath } from "@/lib/admin-path";
import { hasStepUp, staffApi, unwrap } from "@/lib/ops/session";
import { ApproveForm, PayForm } from "./RefundForms";

const queues = [
  ["PAY", "To pay"],
  ["APPROVAL", "To approve"],
  ["PROCESSING", "Being paid by the provider"],
  ["PAID", "Paid"],
] as const;

const reasonText: Record<string, string> = {
  APPOINTMENT_CANCELLED: "Booking cancelled",
  ORDER_ADJUSTMENT: "Part of the deposit kept (no-show) or payment could not be honoured",
  DUPLICATE_PAYMENT: "Duplicate payment",
  CUSTOMER_REQUEST: "Customer request",
  GOODWILL: "Goodwill",
};

const methodText: Record<string, string> = {
  PROVIDER_CHECKOUT: "Provider's checkout page",
};

export default async function RefundsPage({ searchParams }: PageProps<"/ops-console/refunds">) {
  const { queue, cursor } = (await searchParams) as { queue?: string; cursor?: string };
  const current = queues.find(([code]) => code === queue)?.[0] ?? "PAY";
  const api = await staffApi();
  const [list, me, confirmed] = await Promise.all([
    api.GET("/v1/admin/refunds", { params: { query: { queue: current, cursor } } }),
    api.GET("/v1/admin/me"),
    hasStepUp(),
  ]);
  const refunds = unwrap(list);
  const canAct = unwrap(me).permissions.includes("admin.payments.refund");
  const acting = confirmed && canAct;
  return (
    <>
      <PageTitle
        title="Refunds"
        subtitle="Money that goes back to customers: deposits after a cancellation, duplicate payments, late payments for a time that is gone. Send each one to the customer's phone, then record the reference."
      />
      {!confirmed && canAct && <ConfirmPanel what="approve or mark refunds paid" />}
      <nav className="mb-6 flex flex-wrap gap-1 border-b border-border">
        {queues.map(([code, label]) => (
          <Link
            key={code}
            href={withParams(adminPath("/refunds"), { queue: code })}
            className={tabClass(current === code)}
          >
            {label}
          </Link>
        ))}
      </nav>
      {refunds.items.length === 0 ? (
        <Empty>Nothing here.</Empty>
      ) : (
        <Table head={["Customer", "For", "Amount", "Back to", "Status"]}>
          {refunds.items.map((r) => (
            <Fragment key={r.id}>
              <tr>
                <Cell>
                  {r.customerName ?? "Customer"}
                  <span className="bv-type-caption block font-normal text-fg-muted">
                    {r.organization} · {r.marketCode}
                  </span>
                </Cell>
                <Cell>
                  <span className="text-fg-muted">
                    {reasonText[r.reason] ?? r.reason}
                    {r.bookingReference ? ` · ${r.bookingReference}` : ""}
                  </span>
                  {r.note && (
                    <span className="bv-type-caption block text-fg-muted">Note: {r.note}</span>
                  )}
                  {r.reference && (
                    <span className="bv-type-caption block text-fg-muted">
                      Transfer reference: {r.reference}
                    </span>
                  )}
                </Cell>
                <Cell>
                  <span className="text-fg-muted">
                    {formatDisplay(money(r.amountMinor, r.currency), "en")}
                  </span>
                </Cell>
                <Cell>
                  <span className="text-fg-muted">
                    {r.customerPhone ?? "No phone number on file"}
                  </span>
                  {r.paidWith && (
                    <span className="bv-type-caption block text-fg-muted">
                      {methodText[r.paidWith] ?? r.paidWith}
                    </span>
                  )}
                </Cell>
                <Cell>
                  <Badge status={r.status} />
                  <span className="bv-type-caption mt-1 block text-fg-muted">
                    {formatInstant(r.createdAt)}
                  </span>
                </Cell>
              </tr>
              {acting && (current === "APPROVAL" || current === "PAY") && (
                <tr>
                  <td colSpan={5} className="px-4 pb-4">
                    <details>
                      <summary className="bv-type-label-strong cursor-pointer text-primary">
                        {current === "APPROVAL" ? "Review" : "Record the payment"}
                      </summary>
                      <div className="mt-3 max-w-xl">
                        {current === "APPROVAL" ? (
                          <ApproveForm refundId={r.id} />
                        ) : (
                          <PayForm refundId={r.id} />
                        )}
                      </div>
                    </details>
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </Table>
      )}
      <NextPage
        href={
          refunds.page.nextCursor
            ? withParams(adminPath("/refunds"), { queue: current, cursor: refunds.page.nextCursor })
            : null
        }
      />
    </>
  );
}
