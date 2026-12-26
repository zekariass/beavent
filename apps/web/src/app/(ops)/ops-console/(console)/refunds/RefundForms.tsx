"use client";

import { useActionState } from "react";
import { useAdminT } from "@/components/ops/AdminLanguage";
import { approveRefund, payRefund, type RefundState } from "./actions";
import { secondaryButtonLargeClass } from "@/components/business/ui";

const field =
  "min-h-12 rounded-lg border border-border-strong bg-surface-raised px-4 py-2 outline-none focus:border-primary focus:ring-1 focus:ring-primary";

function Result({ state }: { state: RefundState }) {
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

/** A row action: these repeat per row, so none takes the gradient. */
const button = `${secondaryButtonLargeClass} self-start`;

/** A duplicate payment is the customer's money: approving it puts it in the queue to pay. */
export function ApproveForm({ refundId }: { refundId: string }) {
  const { t } = useAdminT();
  const [state, action, pending] = useActionState(
    approveRefund.bind(null, refundId),
    {} as RefundState,
  );
  return (
    <form action={action} className="bv-type-body flex flex-col gap-3">
      <label className="flex flex-col gap-1">
        {t("admin.refunds.noteOptionalAudited")}
        <input name="note" maxLength={500} className={field} />
      </label>
      <Result state={state} />
      <button disabled={pending} className={button}>
        {t("admin.refunds.approve")}
      </button>
    </form>
  );
}

/** After sending the money to the customer's phone: the transfer's reference closes the refund. */
export function PayForm({ refundId }: { refundId: string }) {
  const { t } = useAdminT();
  const [state, action, pending] = useActionState(
    payRefund.bind(null, refundId),
    {} as RefundState,
  );
  return (
    <form action={action} className="bv-type-body flex flex-col gap-3">
      <label className="flex flex-col gap-1">
        {t("admin.refunds.transferLabel")}
        <input name="reference" required maxLength={120} className={field} />
      </label>
      <label className="flex flex-col gap-1">
        {t("admin.refunds.noteOptional")}
        <input name="note" maxLength={500} className={field} />
      </label>
      <Result state={state} />
      <button disabled={pending} className={button}>
        {t("admin.refunds.markPaid")}
      </button>
    </form>
  );
}
