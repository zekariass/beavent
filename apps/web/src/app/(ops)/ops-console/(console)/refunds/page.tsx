import Link from "next/link";
import { Fragment } from "react";
import type { MessageKey } from "@beavent/i18n";
import { formatDisplay, money } from "@beavent/money";
import {
  Badge,
  Cell,
  Empty,
  NextPage,
  PageTitle,
  Table,
  tabClass,
  withParams,
} from "@/components/ops/ui";
import { ConfirmPanel } from "@/components/ops/ConfirmPanel";
import { adminPath } from "@/lib/admin-path";
import { Stamp } from "@/components/ops/Stamp";
import { adminT } from "@/lib/ops/language";
import { hasStepUp, staffApi, unwrap } from "@/lib/ops/session";
import { ApproveForm, PayForm } from "./RefundForms";

const queues = ["PAY", "APPROVAL", "PROCESSING", "PAID"] as const;

export default async function RefundsPage({ searchParams }: PageProps<"/ops-console/refunds">) {
  const { language, t } = await adminT();
  const known = (key: string) => (t(key as MessageKey) === key ? null : t(key as MessageKey));
  const { queue, cursor } = (await searchParams) as { queue?: string; cursor?: string };
  const current = queues.find((code) => code === queue) ?? "PAY";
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
      <PageTitle title={t("admin.nav.refunds")} subtitle={t("admin.refunds.subtitle")} />
      {!confirmed && canAct && <ConfirmPanel what={t("admin.refunds.stepUpWhat")} />}
      <nav className="mb-6 flex flex-wrap gap-1 border-b border-border">
        {queues.map((code) => (
          <Link
            key={code}
            href={withParams(adminPath("/refunds"), { queue: code })}
            className={tabClass(current === code)}
          >
            {t(`admin.refunds.queue.${code}`)}
          </Link>
        ))}
      </nav>
      {refunds.items.length === 0 ? (
        <Empty>{t("admin.empty.nothing")}</Empty>
      ) : (
        <Table
          head={[
            t("admin.refunds.col.customer"),
            t("admin.refunds.col.for"),
            t("admin.col.amount"),
            t("admin.refunds.col.backTo"),
            t("admin.col.status"),
          ]}
          stack
        >
          {refunds.items.map((r) => (
            <Fragment key={r.id}>
              <tr>
                <Cell>
                  {r.customerName ?? t("admin.refunds.customer")}
                  <span className="bv-type-caption block font-normal text-fg-muted">
                    {r.organization} · {r.marketCode}
                  </span>
                </Cell>
                <Cell label={t("admin.refunds.col.for")}>
                  <div className="min-w-0">
                    <span className="text-fg-muted">
                      {known(`admin.refunds.reason.${r.reason}`) ?? r.reason}
                      {r.bookingReference ? ` · ${r.bookingReference}` : ""}
                    </span>
                    {r.note && (
                      <span className="bv-type-caption block text-fg-muted">
                        {t("admin.refunds.note", { note: r.note })}
                      </span>
                    )}
                    {r.reference && (
                      <span className="bv-type-caption block text-fg-muted">
                        {t("admin.refunds.transferRef", { reference: r.reference })}
                      </span>
                    )}
                  </div>
                </Cell>
                <Cell label={t("admin.col.amount")}>
                  <span className="text-fg-muted">
                    {formatDisplay(money(r.amountMinor, r.currency), language)}
                  </span>
                </Cell>
                <Cell label={t("admin.refunds.col.backTo")}>
                  <div className="min-w-0">
                    <span className="text-fg-muted">
                      {r.customerPhone ?? t("admin.refunds.noPhone")}
                    </span>
                    {r.paidWith && (
                      <span className="bv-type-caption block text-fg-muted">
                        {known(`admin.refunds.method.${r.paidWith}`) ?? r.paidWith}
                      </span>
                    )}
                  </div>
                </Cell>
                <Cell label={t("admin.col.status")}>
                  <div className="min-w-0">
                    <Badge status={r.status} />
                    <span className="bv-type-caption mt-1 block text-fg-muted">
                      <Stamp value={r.createdAt} language={language} />
                    </span>
                  </div>
                </Cell>
              </tr>
              {acting && (current === "APPROVAL" || current === "PAY") && (
                <tr>
                  <td colSpan={5} className="px-4 pb-4">
                    <details>
                      <summary className="bv-type-label-strong cursor-pointer text-primary">
                        {current === "APPROVAL"
                          ? t("admin.refunds.review")
                          : t("admin.refunds.recordPayment")}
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
