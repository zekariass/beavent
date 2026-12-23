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
import { DecisionForm, SettleForm } from "./PayoutForms";

const queues = [
  ["APPROVAL", "To approve"],
  ["READY", "To pay"],
  ["PROCESSING", "In a bank batch"],
  ["PAID", "Paid"],
  ["FAILED", "Failed or cancelled"],
] as const;

const reasonText: Record<string, string> = {
  FIRST_PAYOUT: "First payout",
  LARGE_AMOUNT: "Large amount",
  NEW_ACCOUNT: "New payout account",
  RISK_REVIEW: "Risk review",
};

export default async function PayoutsPage({ searchParams }: PageProps<"/ops-console/payouts">) {
  const { queue, cursor } = (await searchParams) as { queue?: string; cursor?: string };
  const current = queues.find(([code]) => code === queue)?.[0] ?? "APPROVAL";
  const api = await staffApi();
  const [list, me, confirmed] = await Promise.all([
    api.GET("/v1/admin/payouts", { params: { query: { queue: current, cursor } } }),
    api.GET("/v1/admin/me"),
    hasStepUp(),
  ]);
  const payouts = unwrap(list);
  const canDecide = unwrap(me).permissions.includes("admin.payouts.approve");
  const acting = confirmed && canDecide;
  return (
    <>
      <PageTitle
        title="Payouts"
        subtitle="Money Beavent holds for businesses and pays out. Approve what the rules held back, pay the rest in a bank batch, then mark each payout paid or failed."
      />
      {!confirmed && canDecide && (
        <ConfirmPanel what="approve, export a bank batch or mark payouts" />
      )}
      <nav className="mb-6 flex flex-wrap gap-1 border-b border-border">
        {queues.map(([code, label]) => (
          <Link
            key={code}
            href={withParams(adminPath("/payouts"), { queue: code })}
            className={tabClass(current === code)}
          >
            {label}
          </Link>
        ))}
      </nav>
      {current === "READY" && acting && payouts.items.length > 0 && (
        <form method="post" action={adminPath("/payouts/export")} className="mb-4">
          <button className="inline-flex min-h-12 items-center rounded-lg bg-brand-gradient px-5 font-semibold text-on-gradient hover:opacity-90">
            Download the bank batch
          </button>
          <p className="bv-type-caption mt-2 text-fg-muted">
            A CSV with full account numbers. The payouts move to “In a bank batch”.
          </p>
        </form>
      )}
      {payouts.items.length === 0 ? (
        <Empty>Nothing here.</Empty>
      ) : (
        <Table
          head={[
            "Organization",
            "Amount",
            "To",
            current === "APPROVAL" ? "Why it needs approval" : "Status",
            "Created",
          ]}
        >
          {payouts.items.map((p) => (
            <Fragment key={p.id}>
              <tr>
                <Cell>
                  <Link href={adminPath(`/organizations/${p.orgId}`)} className="hover:underline">
                    {p.organization}
                  </Link>
                  <span className="bv-type-caption block font-normal text-fg-muted">
                    {p.marketCode}
                  </span>
                </Cell>
                <Cell>
                  <span className="text-fg-muted">
                    {formatDisplay(money(p.amountMinor, p.currency), "en")}
                  </span>
                </Cell>
                <Cell>
                  <span className="text-fg-muted">
                    {p.institutionName} · {p.accountNumberMasked}
                  </span>
                  <span className="bv-type-caption block text-fg-muted">{p.accountName}</span>
                </Cell>
                <Cell>
                  {current === "APPROVAL" && p.approvalReasons.length > 0 ? (
                    <span className="text-fg-muted">
                      {p.approvalReasons.map((r) => reasonText[r] ?? r).join(", ")}
                    </span>
                  ) : (
                    <Badge status={p.status} />
                  )}
                  {p.reference && (
                    <span className="bv-type-caption block text-fg-muted">
                      Bank reference: {p.reference}
                    </span>
                  )}
                  {p.note && (
                    <span className="bv-type-caption block text-fg-muted">Note: {p.note}</span>
                  )}
                </Cell>
                <Cell>
                  <span className="text-fg-muted">{formatInstant(p.createdAt)}</span>
                </Cell>
              </tr>
              {acting && ["APPROVAL", "READY", "PROCESSING", "PAID"].includes(current) && (
                <tr>
                  <td colSpan={5} className="px-4 pb-4">
                    <details>
                      <summary className="bv-type-label-strong cursor-pointer text-primary">
                        {current === "APPROVAL"
                          ? "Review"
                          : current === "PAID"
                            ? "The bank sent it back"
                            : "Record what happened"}
                      </summary>
                      <div className="mt-3 max-w-xl">
                        {current === "APPROVAL" ? (
                          <DecisionForm payoutId={p.id} />
                        ) : (
                          <SettleForm
                            payoutId={p.id}
                            outcomes={current === "PAID" ? ["RETURNED"] : ["PAID", "FAILED"]}
                          />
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
          payouts.page.nextCursor
            ? withParams(adminPath("/payouts"), { queue: current, cursor: payouts.page.nextCursor })
            : null
        }
      />
    </>
  );
}
