import { formatDisplay, money } from "@beavent/money";
import { Fragment } from "react";
import { Badge, Cell, Empty, PageTitle, Table, formatInstant } from "@/components/ops/ui";
import { staffApi, unwrap } from "@/lib/ops/session";
import { ResolveForm, UploadForm } from "./ReconForms";

const kindText: Record<string, string> = {
  AMOUNT_MISMATCH: "The amount is not what we asked for",
  MISSING_INTERNALLY: "The provider has it, we have no such record",
  UNMATCHED: "Nothing of ours matches it",
  MISSING_ON_STATEMENT: "We confirmed this payment; the statement does not show it",
  BALANCE_DIFFERENCE: "The closing balance is not what the ledger says",
};

/** Matching the provider's statement with our own records (plan 3.9). */
export default async function ReconciliationPage() {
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
  const amount = (minor: number, currency: string) => formatDisplay(money(minor, currency), "en");
  return (
    <>
      <PageTitle
        title="Reconciliation"
        subtitle="Upload the provider's statement for some days. Each line is matched to our payments, refunds and payouts; the provider's fees are posted; what does not match waits below until someone says why."
      />
      {staff.permissions.includes("admin.reconciliation") ? (
        <section className="mb-8 flex flex-col gap-3">
          <h2 className="bv-type-title2">Upload a statement</h2>
          <UploadForm accounts={unwrap(accounts).items} />
        </section>
      ) : null}

      <section className="mb-8 flex flex-col gap-3">
        <h2 className="bv-type-title2">To explain ({open.length})</h2>
        {open.length === 0 ? (
          <Empty>Everything matches.</Empty>
        ) : (
          <Table head={["What", "Amount", "Reference", "When"]}>
            {open.map((e) => (
              <Fragment key={`${e.statementId}-${e.lineId ?? e.attemptId ?? e.kind}`}>
                <tr>
                  <Cell>
                    {kindText[e.kind] ?? e.kind}
                    {e.note && (
                      <span className="bv-type-caption block font-normal text-fg-muted">
                        {e.note}
                      </span>
                    )}
                  </Cell>
                  <Cell>
                    <span className="text-fg-muted">{amount(e.amountMinor, e.currency)}</span>
                  </Cell>
                  <Cell>
                    <span className="text-fg-muted">
                      {e.lineType} · {e.reference ?? "no reference"}
                    </span>
                  </Cell>
                  <Cell>
                    <span className="text-fg-muted">{formatInstant(e.occurredAt)}</span>
                  </Cell>
                </tr>
                <tr>
                  <td colSpan={4} className="px-4 pb-4">
                    <details>
                      <summary className="bv-type-label-strong cursor-pointer text-primary">
                        Explain it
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
        <h2 className="bv-type-title2">Statements</h2>
        {rows.length === 0 ? (
          <Empty>No statement has been imported yet.</Empty>
        ) : (
          <Table head={["Provider", "Days", "Lines", "Balance", "Status"]}>
            {rows.map((s) => (
              <tr key={s.id}>
                <Cell>
                  {s.provider}
                  <span className="bv-type-caption block font-normal text-fg-muted">
                    Imported {formatInstant(s.importedAt)}
                  </span>
                </Cell>
                <Cell>
                  <span className="text-fg-muted">
                    {s.from === s.to ? s.from : `${s.from} to ${s.to}`}
                  </span>
                </Cell>
                <Cell>
                  <span className="text-fg-muted">
                    {s.lines} · {s.matched} matched · {s.exceptions} to explain
                  </span>
                </Cell>
                <Cell>
                  {s.differenceMinor != null ? (
                    <span className="text-fg-muted">
                      Statement {amount(s.closingBalanceMinor ?? 0, s.currency)}, ledger{" "}
                      {amount(s.ledgerBalanceMinor ?? 0, s.currency)}, difference{" "}
                      {amount(s.differenceMinor, s.currency)}
                    </span>
                  ) : (
                    "—"
                  )}
                </Cell>
                <Cell>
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
