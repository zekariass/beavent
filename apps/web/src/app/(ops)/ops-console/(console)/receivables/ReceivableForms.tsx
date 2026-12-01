"use client";

import { useActionState } from "react";
import { recordTransfer, setTerms, type ReceivableState } from "./actions";

const field = "rounded-lg border border-border-strong px-3 py-2";
const button =
  "self-start rounded-lg bg-primary px-4 py-2 font-medium text-on-primary hover:bg-primary-pressed disabled:opacity-50";

function Result({ state }: { state: ReceivableState }) {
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

/** Finance records money the business paid to the platform against what it owes. */
export function TransferForm({ orgId, currency }: { orgId: string; currency: string }) {
  const [state, action, pending] = useActionState(
    recordTransfer.bind(null, orgId, currency),
    {} as ReceivableState,
  );
  return (
    <form action={action} className="flex flex-col gap-2 text-sm">
      <label className="flex flex-col gap-1">
        Amount received ({currency})
        <input name="amount" required inputMode="decimal" className={field} />
      </label>
      <label className="flex flex-col gap-1">
        Reference of the transfer
        <input name="reference" required maxLength={120} className={field} />
      </label>
      <Result state={state} />
      <button disabled={pending} className={button}>
        Record the transfer
      </button>
    </form>
  );
}

/** How the business pays back, and how much the platform will fund for it. */
export function TermsForm({
  orgId,
  currency,
  mode,
  capBps,
  limit,
  limitSet,
}: {
  orgId: string;
  currency: string;
  mode: string;
  capBps: number;
  limit: number;
  limitSet: boolean;
}) {
  const [state, action, pending] = useActionState(
    setTerms.bind(null, orgId, currency),
    {} as ReceivableState,
  );
  return (
    <form action={action} className="flex flex-col gap-2 text-sm">
      <label className="flex flex-col gap-1">
        How it pays back
        <select name="mode" defaultValue={mode} className={field}>
          <option value="SPLIT_TOP_UP">Taken from the split of its next payments</option>
          <option value="INVOICE">By invoice: finance records each transfer</option>
        </select>
      </label>
      <label className="flex flex-col gap-1">
        Most one payment gives back (percent of what the business would be paid from it)
        <input
          name="percent"
          required
          inputMode="numeric"
          defaultValue={capBps / 100}
          className={field}
        />
      </label>
      <label className="flex flex-col gap-1">
        Most Beavent funds in refunds for it ({currency}; empty for Beavent&apos;s own limit)
        <input
          name="limit"
          inputMode="decimal"
          defaultValue={limitSet ? (limit / 100).toString() : ""}
          className={field}
        />
      </label>
      <label className="flex flex-col gap-1">
        Why (audited)
        <input name="reason" required minLength={5} maxLength={500} className={field} />
      </label>
      <Result state={state} />
      <button disabled={pending} className={button}>
        Save
      </button>
    </form>
  );
}
