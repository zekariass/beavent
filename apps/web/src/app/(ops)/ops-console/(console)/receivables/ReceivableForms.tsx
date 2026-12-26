"use client";

import { useActionState } from "react";
import { useAdminT } from "@/components/ops/AdminLanguage";
import { recordTransfer, setTerms, type ReceivableState } from "./actions";
import { secondaryButtonLargeClass } from "@/components/business/ui";

const field =
  "min-h-12 rounded-lg border border-border-strong bg-surface-raised px-4 py-2 outline-none focus:border-primary focus:ring-1 focus:ring-primary";
/** A row action: these repeat per row, so none takes the gradient. */
const button = `${secondaryButtonLargeClass} self-start`;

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
  const { t } = useAdminT();
  const [state, action, pending] = useActionState(
    recordTransfer.bind(null, orgId, currency),
    {} as ReceivableState,
  );
  return (
    <form action={action} className="bv-type-body flex flex-col gap-3">
      <label className="flex flex-col gap-1">
        {t("admin.recv.amountReceived", { currency })}
        <input name="amount" required inputMode="decimal" className={field} />
      </label>
      <label className="flex flex-col gap-1">
        {t("admin.recv.transferRef")}
        <input name="reference" required maxLength={120} className={field} />
      </label>
      <Result state={state} />
      <button disabled={pending} className={button}>
        {t("admin.recv.recordBtn")}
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
  const { t } = useAdminT();
  const [state, action, pending] = useActionState(
    setTerms.bind(null, orgId, currency),
    {} as ReceivableState,
  );
  return (
    <form action={action} className="bv-type-body flex flex-col gap-3">
      <label className="flex flex-col gap-1">
        {t("admin.recv.howPays")}
        <select name="mode" defaultValue={mode} className={field}>
          <option value="SPLIT_TOP_UP">{t("admin.recv.opt.split")}</option>
          <option value="INVOICE">{t("admin.recv.opt.invoice")}</option>
        </select>
      </label>
      <label className="flex flex-col gap-1">
        {t("admin.recv.percentLabel")}
        <input
          name="percent"
          required
          inputMode="numeric"
          defaultValue={capBps / 100}
          className={field}
        />
      </label>
      <label className="flex flex-col gap-1">
        {t("admin.recv.limitLabel", { currency })}
        <input
          name="limit"
          inputMode="decimal"
          defaultValue={limitSet ? (limit / 100).toString() : ""}
          className={field}
        />
      </label>
      <label className="flex flex-col gap-1">
        {t("admin.recv.why")}
        <input name="reason" required minLength={5} maxLength={500} className={field} />
      </label>
      <Result state={state} />
      <button disabled={pending} className={button}>
        {t("admin.recv.save")}
      </button>
    </form>
  );
}
