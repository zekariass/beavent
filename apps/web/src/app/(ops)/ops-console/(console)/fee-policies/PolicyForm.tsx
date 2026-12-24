"use client";

import { useActionState } from "react";
import { useAdminT } from "@/components/ops/AdminLanguage";
import { changePolicy, type PolicyState } from "./actions";

const field =
  "bv-type-body min-h-12 rounded-lg border border-border-strong bg-surface-raised px-4 py-2 font-normal outline-none focus:border-primary focus:ring-1 focus:ring-primary";

export function PolicyForm({
  marketCode,
  cause,
  percent,
}: {
  marketCode: string;
  cause: string;
  percent: number;
}) {
  const { t } = useAdminT();
  const [state, action, pending] = useActionState(
    changePolicy.bind(null, marketCode, cause),
    {} as PolicyState,
  );
  return (
    <form action={action} className="bv-type-body flex flex-col gap-3">
      <label className="bv-type-label flex flex-col gap-1.5">
        {t("admin.fee.shareLabel")}
        <input
          name="percent"
          required
          inputMode="numeric"
          defaultValue={percent}
          className={field}
        />
      </label>
      <label className="bv-type-label flex flex-col gap-1.5">
        {t("admin.fee.reasonLabel")}
        <input name="reason" required minLength={5} maxLength={500} className={field} />
      </label>
      {state.error && (
        <p role="alert" className="text-danger">
          {state.error}
        </p>
      )}
      {state.done && <p className="text-success">{state.done}</p>}
      <button
        disabled={pending}
        className="self-start inline-flex min-h-12 items-center rounded-lg bg-brand-gradient px-5 font-semibold text-on-gradient hover:opacity-90 disabled:opacity-50"
      >
        {t("admin.fee.save")}
      </button>
    </form>
  );
}
