"use client";

import { useActionState } from "react";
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
  const [state, action, pending] = useActionState(
    decidePayout.bind(null, payoutId),
    {} as PayoutState,
  );
  return (
    <form action={action} className="bv-type-body flex flex-col gap-3">
      <div className="flex gap-4">
        {[
          ["APPROVE", "Approve"],
          ["REJECT", "Reject"],
        ].map(([value, label]) => (
          <label key={value} className="flex items-center gap-1.5">
            <input type="radio" name="decision" value={value} required /> {label}
          </label>
        ))}
      </div>
      <label className="flex flex-col gap-1">
        Reason (audited; the business is told when you reject)
        <textarea name="reason" required minLength={5} maxLength={500} rows={2} className={field} />
      </label>
      <Result state={state} />
      <button
        disabled={pending}
        className="self-start inline-flex min-h-12 items-center rounded-lg bg-brand-gradient px-5 font-semibold text-on-gradient hover:opacity-90 disabled:opacity-50"
      >
        Save decision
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
  const label = { PAID: "Paid", FAILED: "Failed", RETURNED: "Returned by the bank" } as const;
  return (
    <form action={action} className="bv-type-body flex flex-col gap-3">
      <div className="flex flex-wrap gap-4">
        {outcomes.map((value) => (
          <label key={value} className="flex items-center gap-1.5">
            <input type="radio" name="outcome" value={value} required /> {label[value]}
          </label>
        ))}
      </div>
      <label className="flex flex-col gap-1">
        Bank reference (when paid)
        <input name="reference" maxLength={120} className={field} />
      </label>
      <label className="flex flex-col gap-1">
        Reason (when failed or returned; the business is told)
        <input name="reason" maxLength={500} className={field} />
      </label>
      <Result state={state} />
      <button
        disabled={pending}
        className="self-start inline-flex min-h-12 items-center rounded-lg bg-brand-gradient px-5 font-semibold text-on-gradient hover:opacity-90 disabled:opacity-50"
      >
        Save
      </button>
    </form>
  );
}
