"use client";

import { useActionState } from "react";
import { useAdminT } from "@/components/ops/AdminLanguage";
import { recordPrefund, type PrefundState } from "./actions";

const field =
  "min-h-12 rounded-lg border border-border-strong bg-surface-raised px-4 py-2 outline-none focus:border-primary focus:ring-1 focus:ring-primary";
const button =
  "self-start inline-flex min-h-12 items-center rounded-lg bg-brand-gradient px-5 font-semibold text-on-gradient hover:opacity-90 disabled:opacity-50";

/** The amount and the reference of the transfer, for one organization. The currency is the market's (ETB for the pilot). */
export function PrefundForm({ orgId }: { orgId: string }) {
  const { t } = useAdminT();
  const [state, action, pending] = useActionState(
    recordPrefund.bind(null, orgId, "ETB"),
    {} as PrefundState,
  );
  return (
    <form action={action} className="bv-type-body flex flex-col gap-3">
      <label className="flex flex-col gap-1">
        {t("admin.recv.amountReceived", { currency: "ETB" })}
        <input name="amount" required inputMode="decimal" className={field} />
      </label>
      <label className="flex flex-col gap-1">
        {t("admin.prefund.reference")}
        <input name="reference" required minLength={3} maxLength={120} className={field} />
        <span className="bv-type-caption text-fg-muted">{t("admin.prefund.referenceHint")}</span>
      </label>
      {state.error && (
        <p role="alert" className="text-danger">
          {state.error}
        </p>
      )}
      {state.done && <p className="text-success">{state.done}</p>}
      <button disabled={pending} className={button}>
        {t("admin.prefund.record")}
      </button>
    </form>
  );
}
