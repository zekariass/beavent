import { formatDisplay, money } from "@beavent/money";
import { Empty, PageTitle } from "@/components/ops/ui";
import { ConfirmPanel } from "@/components/ops/ConfirmPanel";
import { hasStepUp, staffApi, unwrap } from "@/lib/ops/session";
import { TermsForm, TransferForm } from "./ReceivableForms";

const modeText: Record<string, string> = {
  SPLIT_TOP_UP: "from the split of its next payments",
  INVOICE: "by invoice",
};

export default async function ReceivablesPage() {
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
  const show = (minor: number, currency: string) => formatDisplay(money(minor, currency), "en");
  return (
    <>
      <PageTitle
        title="Money owed to Beavent"
        subtitle="When Chapa pays a business at source, a refund is paid from Beavent's balance and the business owes it back; so do the fees on sales paid at the venue. Payments carry part of it back, or finance records a transfer."
      />
      {!confirmed && canAct && <ConfirmPanel what="change terms or record a transfer" />}

      <section className="mb-8">
        <h2 className="bv-type-title2 mb-3">Refund float</h2>
        {floats.length === 0 ? (
          <Empty>
            Refunds are not paid from Beavent&apos;s balance with this payment provider.
          </Empty>
        ) : (
          <ul className="divide-y divide-border border-y border-border">
            {floats.map((f) => (
              <li key={`${f.provider}-${f.currency}`} className="flex flex-col gap-1 py-3">
                <p className="font-medium">
                  {f.provider} · {show(f.availableMinor, f.currency)} available
                </p>
                <p className="text-sm text-fg-muted">
                  The books say {show(f.holdsMinor, f.currency)} is held there, and{" "}
                  {show(f.promisedMinor, f.currency)} is promised in refunds not yet paid. Minimum{" "}
                  {show(f.minimumMinor, f.currency)}.
                </p>
                {f.low && (
                  <p role="alert" className="text-danger">
                    The float is below its minimum. Put money into the {f.provider} balance so the
                    next refunds can be paid.
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <h2 className="bv-type-title2 mb-3">Businesses that owe Beavent</h2>
      {sellers.length === 0 ? (
        <Empty>No business owes Beavent anything.</Empty>
      ) : (
        <ul className="divide-y divide-border border-y border-border">
          {sellers.map((s) => (
            <li key={`${s.orgId}-${s.currency}`} className="flex flex-col gap-3 py-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="font-medium">{s.organization}</p>
                <p className="text-lg font-semibold">
                  {show(s.refundsOwedMinor + s.feesOwedMinor, s.currency)}
                </p>
              </div>
              <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-fg-muted">Refunds Beavent paid for it</dt>
                  <dd>{show(s.refundsOwedMinor, s.currency)}</dd>
                </div>
                <div>
                  <dt className="text-fg-muted">Fees on sales paid at the venue</dt>
                  <dd>{show(s.feesOwedMinor, s.currency)}</dd>
                </div>
                <div>
                  <dt className="text-fg-muted">Paid back so far</dt>
                  <dd>{show(s.recoveredMinor, s.currency)}</dd>
                </div>
                <div>
                  <dt className="text-fg-muted">Pays back</dt>
                  <dd>
                    {modeText[s.mode] ?? s.mode}
                    {s.mode === "SPLIT_TOP_UP" && `, up to ${s.capBps / 100} % of a payment`}
                  </dd>
                </div>
                <div>
                  <dt className="text-fg-muted">Most funded in refunds</dt>
                  <dd>
                    {show(s.exposureCapMinor, s.currency)}
                    {!s.exposureCapSet && " (Beavent's own limit)"}
                  </dd>
                </div>
              </dl>
              {acting && (
                <div className="flex flex-col gap-2">
                  <details className="text-sm">
                    <summary className="cursor-pointer font-semibold text-primary">
                      Record a transfer
                    </summary>
                    <div className="mt-3 max-w-xl">
                      <TransferForm orgId={s.orgId} currency={s.currency} />
                    </div>
                  </details>
                  <details className="text-sm">
                    <summary className="cursor-pointer font-semibold text-primary">
                      Change terms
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
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
