import { formatDisplay, money } from "@beavent/money";
import type { MessageKey } from "@beavent/i18n";
import { Fragment } from "react";
import { Cell, Empty, PageTitle, Table } from "@/components/ops/ui";
import { ConfirmPanel } from "@/components/ops/ConfirmPanel";
import { adminT } from "@/lib/ops/language";
import { hasStepUp, staffApi, unwrap } from "@/lib/ops/session";
import { TermsForm, TransferForm } from "./ReceivableForms";

export default async function ReceivablesPage() {
  const { language, t } = await adminT();
  const api = await staffApi();
  const [owing, float, me, confirmed] = await Promise.all([
    api.GET("/v1/admin/receivables"),
    api.GET("/v1/admin/refund-float"),
    api.GET("/v1/admin/me"),
    hasStepUp(),
  ]);
  const sellers = unwrap(owing).items;
  const floats = unwrap(float).items;
  const canAct = unwrap(me).permissions.includes("admin.payments.refund");
  const acting = confirmed && canAct;
  const show = (minor: number, currency: string) => formatDisplay(money(minor, currency), language);
  return (
    <>
      <PageTitle title={t("admin.recv.title")} subtitle={t("admin.recv.subtitle")} />
      {!confirmed && canAct && <ConfirmPanel what={t("admin.recv.stepUpWhat")} />}

      <section className="mb-8">
        <h2 className="bv-type-title2 mb-3">{t("admin.recv.float")}</h2>
        {floats.length === 0 ? (
          <Empty>{t("admin.recv.noFloat")}</Empty>
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {floats.map((f) => (
              <li key={`${f.provider}-${f.currency}`} className="flex flex-col gap-1 px-4 py-3">
                <p className="bv-type-body font-semibold">
                  {t("admin.recv.floatLine", {
                    provider: f.provider,
                    available: show(f.availableMinor, f.currency),
                  })}
                </p>
                <p className="bv-type-caption text-fg-muted">
                  {t("admin.recv.floatDetail", {
                    holds: show(f.holdsMinor, f.currency),
                    promised: show(f.promisedMinor, f.currency),
                    minimum: show(f.minimumMinor, f.currency),
                  })}
                </p>
                {f.low && (
                  <p role="alert" className="text-danger">
                    {t("admin.recv.floatLow", { provider: f.provider })}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <h2 className="bv-type-title2 mb-3">{t("admin.recv.owing")}</h2>
      {sellers.length === 0 ? (
        <Empty>{t("admin.recv.noneOwe")}</Empty>
      ) : (
        <Table
          head={[
            t("admin.col.organization"),
            t("admin.recv.col.owed"),
            t("admin.recv.col.refunds"),
            t("admin.recv.col.fees"),
            t("admin.recv.col.paidBack"),
            t("admin.recv.col.paysBack"),
          ]}
          stack
        >
          {sellers.map((s) => (
            <Fragment key={`${s.orgId}-${s.currency}`}>
              <tr>
                <Cell>{s.organization}</Cell>
                <Cell label={t("admin.recv.col.owed")}>
                  {show(s.refundsOwedMinor + s.feesOwedMinor, s.currency)}
                </Cell>
                <Cell label={t("admin.recv.col.refunds")}>
                  <span className="text-fg-muted">{show(s.refundsOwedMinor, s.currency)}</span>
                </Cell>
                <Cell label={t("admin.recv.col.fees")}>
                  <span className="text-fg-muted">{show(s.feesOwedMinor, s.currency)}</span>
                </Cell>
                <Cell label={t("admin.recv.col.paidBack")}>
                  <span className="text-fg-muted">{show(s.recoveredMinor, s.currency)}</span>
                </Cell>
                <Cell label={t("admin.recv.col.paysBack")}>
                  <div className="min-w-0">
                    <span className="text-fg-muted">
                      {t(`admin.recv.mode.${s.mode}` as MessageKey) === `admin.recv.mode.${s.mode}`
                        ? s.mode
                        : t(`admin.recv.mode.${s.mode}` as MessageKey)}
                      {s.mode === "SPLIT_TOP_UP" &&
                        t("admin.recv.upTo", { percent: s.capBps / 100 })}
                    </span>
                    <span className="bv-type-caption block text-fg-muted">
                      {t("admin.recv.mostFunded", { amount: show(s.exposureCapMinor, s.currency) })}
                      {!s.exposureCapSet && t("admin.recv.ownLimit")}
                    </span>
                  </div>
                </Cell>
              </tr>
              {acting && (
                <tr>
                  <td colSpan={6} className="px-4 pb-4">
                    <div className="flex flex-col gap-2">
                      <details>
                        <summary className="bv-type-label-strong cursor-pointer text-primary">
                          {t("admin.recv.recordTransfer")}
                        </summary>
                        <div className="mt-3 max-w-xl">
                          <TransferForm orgId={s.orgId} currency={s.currency} />
                        </div>
                      </details>
                      <details>
                        <summary className="bv-type-label-strong cursor-pointer text-primary">
                          {t("admin.recv.changeTerms")}
                        </summary>
                        <div className="mt-3 max-w-xl">
                          <TermsForm
                            orgId={s.orgId}
                            currency={s.currency}
                            mode={s.mode}
                            capBps={s.capBps}
                            limit={s.exposureCapMinor}
                            limitSet={s.exposureCapSet}
                          />
                        </div>
                      </details>
                    </div>
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </Table>
      )}
    </>
  );
}
