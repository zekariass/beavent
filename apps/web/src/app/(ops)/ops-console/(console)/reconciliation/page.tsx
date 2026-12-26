import { formatDisplay, money } from "@beavent/money";
import { Fragment } from "react";
import type { MessageKey } from "@beavent/i18n";
import { Badge, Cell, Empty, PageTitle, Table } from "@/components/ops/ui";
import { Stamp } from "@/components/ops/Stamp";
import { stampText } from "@/lib/ops/format";
import { adminT } from "@/lib/ops/language";
import { staffApi, unwrap } from "@/lib/ops/session";
import { ResolveForm, UploadForm } from "./ReconForms";

/** Matching the provider's statement with our own records (plan 3.9). */
export default async function ReconciliationPage() {
  const { language, t } = await adminT();
  const api = await staffApi();
  const [accounts, statements, exceptions, me] = await Promise.all([
    api.GET("/v1/admin/reconciliation/accounts"),
    api.GET("/v1/admin/reconciliation/statements"),
    api.GET("/v1/admin/reconciliation/exceptions"),
    api.GET("/v1/admin/me"),
  ]);
  const staff = unwrap(me);
  const rows = unwrap(statements).items;
  const open = unwrap(exceptions).items;
  const amount = (minor: number, currency: string) =>
    formatDisplay(money(minor, currency), language);
  return (
    <>
      <PageTitle title={t("admin.nav.reconciliation")} subtitle={t("admin.recon.subtitle")} />
      {staff.permissions.includes("admin.reconciliation") ? (
        <section className="mb-8 flex flex-col gap-3">
          <h2 className="bv-type-title2">{t("admin.recon.upload")}</h2>
          <UploadForm accounts={unwrap(accounts).items} />
        </section>
      ) : null}

      <section className="mb-8 flex flex-col gap-3">
        <h2 className="bv-type-title2">{t("admin.recon.toExplain", { count: open.length })}</h2>
        {open.length === 0 ? (
          <Empty>{t("admin.recon.allMatch")}</Empty>
        ) : (
          <Table
            head={[
              t("admin.recon.col.what"),
              t("admin.col.amount"),
              t("admin.recon.col.reference"),
              t("admin.recon.col.when"),
            ]}
            stack
          >
            {open.map((e) => (
              <Fragment key={`${e.statementId}-${e.lineId ?? e.attemptId ?? e.kind}`}>
                <tr>
                  <Cell>
                    {t(`admin.recon.kind.${e.kind}` as MessageKey) === `admin.recon.kind.${e.kind}`
                      ? e.kind
                      : t(`admin.recon.kind.${e.kind}` as MessageKey)}
                    {e.note && (
                      <span className="bv-type-caption block font-normal text-fg-muted">
                        {e.note}
                      </span>
                    )}
                  </Cell>
                  <Cell label={t("admin.col.amount")}>
                    <span className="text-fg-muted">{amount(e.amountMinor, e.currency)}</span>
                  </Cell>
                  <Cell label={t("admin.recon.col.reference")}>
                    <span className="text-fg-muted">
                      {e.lineType} · {e.reference ?? t("admin.recon.noReference")}
                    </span>
                  </Cell>
                  <Cell label={t("admin.recon.col.when")}>
                    <span className="text-fg-muted">
                      <Stamp value={e.occurredAt} language={language} />
                    </span>
                  </Cell>
                </tr>
                <tr>
                  <td colSpan={4} className="px-4 pb-4">
                    <details>
                      <summary className="bv-type-label-strong cursor-pointer text-primary">
                        {t("admin.recon.explain")}
                      </summary>
                      <div className="mt-3 max-w-xl">
                        <ResolveForm
                          statementId={e.statementId}
                          lineId={e.lineId ?? null}
                          attemptId={e.attemptId ?? null}
                        />
                      </div>
                    </details>
                  </td>
                </tr>
              </Fragment>
            ))}
          </Table>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="bv-type-title2">{t("admin.recon.statements")}</h2>
        {rows.length === 0 ? (
          <Empty>{t("admin.recon.noStatements")}</Empty>
        ) : (
          <Table
            head={[
              t("admin.recon.col.provider"),
              t("admin.recon.col.days"),
              t("admin.recon.col.lines"),
              t("admin.recon.col.balance"),
              t("admin.col.status"),
            ]}
            stack
          >
            {rows.map((s) => (
              <tr key={s.id}>
                <Cell>
                  {s.provider}
                  <span className="bv-type-caption block font-normal text-fg-muted">
                    {t("admin.recon.imported", { when: stampText(s.importedAt, language) })}
                  </span>
                </Cell>
                <Cell label={t("admin.recon.col.days")}>
                  <span className="text-fg-muted">
                    {s.from === s.to ? s.from : t("admin.recon.range", { from: s.from, to: s.to })}
                  </span>
                </Cell>
                <Cell label={t("admin.recon.col.lines")}>
                  <span className="text-fg-muted">
                    {t("admin.recon.lineCounts", {
                      lines: s.lines,
                      matched: s.matched,
                      exceptions: s.exceptions,
                    })}
                  </span>
                </Cell>
                <Cell label={t("admin.recon.col.balance")}>
                  {s.differenceMinor != null ? (
                    <span className="text-fg-muted">
                      {t("admin.recon.balances", {
                        statement: amount(s.closingBalanceMinor ?? 0, s.currency),
                        ledger: amount(s.ledgerBalanceMinor ?? 0, s.currency),
                        difference: amount(s.differenceMinor, s.currency),
                      })}
                    </span>
                  ) : (
                    "—"
                  )}
                </Cell>
                <Cell label={t("admin.col.status")}>
                  <Badge status={s.status} />
                </Cell>
              </tr>
            ))}
          </Table>
        )}
      </section>
    </>
  );
}
