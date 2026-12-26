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
import { DecisionForm, SettleForm } from "./PayoutForms";

const queues = ["APPROVAL", "READY", "PROCESSING", "PAID", "FAILED"] as const;

export default async function PayoutsPage({ searchParams }: PageProps<"/ops-console/payouts">) {
  const { language, t } = await adminT();
  const { queue, cursor } = (await searchParams) as { queue?: string; cursor?: string };
  const current = queues.find((code) => code === queue) ?? "APPROVAL";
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
      <PageTitle title={t("admin.nav.payouts")} subtitle={t("admin.payouts.subtitle")} />
      {!confirmed && canDecide && <ConfirmPanel what={t("admin.payouts.stepUpWhat")} />}
      <nav className="mb-6 flex flex-wrap gap-1 border-b border-border">
        {queues.map((code) => (
          <Link
            key={code}
            href={withParams(adminPath("/payouts"), { queue: code })}
            className={tabClass(current === code)}
          >
            {t(`admin.payouts.queue.${code}`)}
          </Link>
        ))}
      </nav>
      {current === "READY" && acting && payouts.items.length > 0 && (
        <form method="post" action={adminPath("/payouts/export")} className="mb-4">
          <button className="inline-flex min-h-12 items-center rounded-lg bg-brand-gradient px-5 font-semibold text-on-gradient hover:opacity-90">
            {t("admin.payouts.download")}
          </button>
          <p className="bv-type-caption mt-2 text-fg-muted">{t("admin.payouts.downloadHint")}</p>
        </form>
      )}
      {payouts.items.length === 0 ? (
        <Empty>{t("admin.empty.nothing")}</Empty>
      ) : (
        <Table
          head={[
            t("admin.col.organization"),
            t("admin.col.amount"),
            t("admin.col.to"),
            current === "APPROVAL" ? t("admin.payouts.why") : t("admin.col.status"),
            t("admin.col.created"),
          ]}
          stack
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
                <Cell label={t("admin.col.amount")}>
                  <span className="text-fg-muted">
                    {formatDisplay(money(p.amountMinor, p.currency), language)}
                  </span>
                </Cell>
                <Cell label={t("admin.col.to")}>
                  <div className="min-w-0">
                    <span className="text-fg-muted">
                      {p.institutionName} · {p.accountNumberMasked}
                    </span>
                    <span className="bv-type-caption block text-fg-muted">{p.accountName}</span>
                  </div>
                </Cell>
                <Cell
                  label={current === "APPROVAL" ? t("admin.payouts.why") : t("admin.col.status")}
                >
                  <div className="min-w-0">
                    {current === "APPROVAL" && p.approvalReasons.length > 0 ? (
                      <span className="text-fg-muted">
                        {p.approvalReasons
                          .map((r) => {
                            const key = `admin.payouts.reason.${r}` as MessageKey;
                            return t(key) === key ? r : t(key);
                          })
                          .join(", ")}
                      </span>
                    ) : (
                      <Badge status={p.status} />
                    )}
                    {p.reference && (
                      <span className="bv-type-caption block text-fg-muted">
                        {t("admin.payouts.bankRef", { reference: p.reference })}
                      </span>
                    )}
                    {p.note && (
                      <span className="bv-type-caption block text-fg-muted">
                        {t("admin.payouts.note", { note: p.note })}
                      </span>
                    )}
                  </div>
                </Cell>
                <Cell label={t("admin.col.created")}>
                  <span className="text-fg-muted">
                    <Stamp value={p.createdAt} language={language} />
                  </span>
                </Cell>
              </tr>
              {acting && ["APPROVAL", "READY", "PROCESSING", "PAID"].includes(current) && (
                <tr>
                  <td colSpan={5} className="px-4 pb-4">
                    <details>
                      <summary className="bv-type-label-strong cursor-pointer text-primary">
                        {current === "APPROVAL"
                          ? t("admin.payouts.review")
                          : current === "PAID"
                            ? t("admin.payouts.returnedBySent")
                            : t("admin.payouts.record")}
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
