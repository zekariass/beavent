"use client";

import { useActionState } from "react";
import { useAdminT } from "@/components/ops/AdminLanguage";
import { decidePayout, settlePayout, type PayoutState } from "./actions";

const field =
  "min-h-12 rounded-lg border border-border-strong bg-surface-raised px-4 py-2 outline-none focus:border-primary focus:ring-1 focus:ring-primary";

function Result({ state }: { state: PayoutState }) {
  return (
    <>
      {state.error && (
        <p role="alert" className="text-danger">
          {state.error}
        </p>
      )}
      {state.done && <p className="text-success">{state.done}</p>}
    </>
  );
}

/** Approve or reject a payout that waits for approval. */
export function DecisionForm({ payoutId }: { payoutId: string }) {
  const { t } = useAdminT();
  const [state, action, pending] = useActionState(
    decidePayout.bind(null, payoutId),
    {} as PayoutState,
  );
  return (
    <form action={action} className="bv-type-body flex flex-col gap-3">
      <div className="flex gap-4">
        {[
          ["APPROVE", t("admin.action.approve")],
          ["REJECT", t("admin.action.reject")],
        ].map(([value, label]) => (
          <label key={value} className="flex items-center gap-1.5">
            <input type="radio" name="decision" value={value} required /> {label}
          </label>
        ))}
      </div>
      <label className="flex flex-col gap-1">
        {t("admin.payouts.decisionReason")}
        <textarea name="reason" required minLength={5} maxLength={500} rows={2} className={field} />
      </label>
      <Result state={state} />
      <button
        disabled={pending}
        className="self-start inline-flex min-h-12 items-center rounded-lg bg-brand-gradient px-5 font-semibold text-on-gradient hover:opacity-90 disabled:opacity-50"
      >
        {t("admin.decision.save")}
      </button>
    </form>
  );
}

/** What happened in the bank: paid (with its reference), failed, or sent back. */
export function SettleForm({
  payoutId,
  outcomes,
}: {
  payoutId: string;
  outcomes: readonly ("PAID" | "FAILED" | "RETURNED")[];
}) {
  const [state, action, pending] = useActionState(
    settlePayout.bind(null, payoutId),
    {} as PayoutState,
  );
  const { t } = useAdminT();
  return (
    <form action={action} className="bv-type-body flex flex-col gap-3">
      <div className="flex flex-wrap gap-4">
        {outcomes.map((value) => (
          <label key={value} className="flex items-center gap-1.5">
            <input type="radio" name="outcome" value={value} required />{" "}
            {t(`admin.payouts.outcome.${value}`)}
          </label>
        ))}
      </div>
      <label className="flex flex-col gap-1">
        {t("admin.payouts.refLabel")}
        <input name="reference" maxLength={120} className={field} />
      </label>
      <label className="flex flex-col gap-1">
        {t("admin.payouts.reasonLabel")}
        <input name="reason" maxLength={500} className={field} />
      </label>
      <Result state={state} />
      <button
        disabled={pending}
        className="self-start inline-flex min-h-12 items-center rounded-lg bg-brand-gradient px-5 font-semibold text-on-gradient hover:opacity-90 disabled:opacity-50"
      >
        {t("admin.payouts.save")}
      </button>
    </form>
  );
}
