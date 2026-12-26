import type { MessageKey } from "@beavent/i18n";
import { Fragment } from "react";
import { Cell, Empty, PageTitle, Table } from "@/components/ops/ui";
import { ConfirmPanel } from "@/components/ops/ConfirmPanel";
import { adminT } from "@/lib/ops/language";
import { hasStepUp, staffApi, unwrap } from "@/lib/ops/session";
import { PolicyForm } from "./PolicyForm";

export default async function FeePoliciesPage() {
  const { t } = await adminT();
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
      <PageTitle title={t("admin.nav.feePolicies")} subtitle={t("admin.fee.subtitle")} />
      {!confirmed && canAct && <ConfirmPanel what={t("admin.fee.stepUpWhat")} />}
      {markets.length === 0 ? (
        <Empty>{t("admin.fee.noPolicy")}</Empty>
      ) : (
        <Table
          head={[t("admin.col.market"), t("admin.fee.col.when"), t("admin.fee.col.back")]}
          stack
        >
          {markets.flatMap((market) =>
            policies
              .filter((p) => p.marketCode === market)
              .map((p) => (
                <Fragment key={`${market}-${p.cause}`}>
                  <tr>
                    <Cell>{market}</Cell>
                    <Cell label={t("admin.fee.col.when")}>
                      <span className="text-fg-muted">
                        {t(`admin.fee.cause.${p.cause}` as MessageKey) ===
                        `admin.fee.cause.${p.cause}`
                          ? p.cause
                          : t(`admin.fee.cause.${p.cause}` as MessageKey)}
                      </span>
                    </Cell>
                    <Cell label={t("admin.fee.col.back")}>
                      <span className="text-fg-muted">
                        {p.returnedBps === 10_000
                          ? t("admin.fee.all")
                          : p.returnedBps === 0
                            ? t("admin.fee.none")
                            : t("admin.fee.percent", { percent: p.returnedBps / 100 })}
                      </span>
                    </Cell>
                  </tr>
                  {acting && (
                    <tr>
                      <td colSpan={3} className="px-4 pb-4">
                        <details>
                          <summary className="bv-type-label-strong cursor-pointer text-primary">
                            {t("admin.fee.change")}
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
