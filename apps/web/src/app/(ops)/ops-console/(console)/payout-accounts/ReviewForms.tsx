"use client";

import { useActionState, useState } from "react";
import { radioClass } from "@/components/business/ui";
import { useAdminT } from "@/components/ops/AdminLanguage";
import { decide, reveal, type ReviewState } from "./actions";

/** Shows the full account number once, after a fresh code and a reason (both audited). */
export function RevealForm({ accountId }: { accountId: string }) {
  const { t } = useAdminT();
  const [state, action, pending] = useActionState(reveal.bind(null, accountId), {} as ReviewState);
  return (
    <form action={action} className="bv-type-body flex flex-col gap-3">
      <label className="bv-type-label flex flex-col gap-1.5">
        {t("admin.pa.revealReason")}
        <input
          name="reason"
          required
          minLength={5}
          maxLength={500}
          className="bv-type-body min-h-12 rounded-lg border border-border-strong bg-surface-raised px-4 py-3 font-normal outline-none focus:border-primary focus:ring-1 focus:ring-primary"
        />
      </label>
      {state.error && (
        <p role="alert" className="text-danger">
          {state.error}
        </p>
      )}
      {state.accountNumber && (
        <p className="font-mono text-base" aria-live="polite">
          {state.accountNumber}
        </p>
      )}
      <button
        disabled={pending}
        className="inline-flex min-h-12 items-center self-start rounded-lg border border-border-strong bg-surface-raised px-5 font-semibold hover:bg-surface disabled:opacity-50"
      >
        {t("admin.pa.reveal")}
      </button>
    </form>
  );
}

export function DecisionForm({ accountId }: { accountId: string }) {
  const { t } = useAdminT();
  const [state, action, pending] = useActionState(decide.bind(null, accountId), {} as ReviewState);
  const [choice, setChoice] = useState("");
  return (
    <form action={action} className="bv-type-body flex flex-col gap-3">
      <div className="flex flex-col">
        {[
          ["APPROVE", t("admin.action.approve")],
          ["REJECT", t("admin.action.reject")],
        ].map(([value, label]) => (
          <label
            key={value}
            className="flex min-h-12 cursor-pointer items-center justify-between gap-4 border-b border-border"
          >
            {label}
            <input
              type="radio"
              name="decision"
              value={value}
              required
              checked={choice === value}
              onChange={() => setChoice(value)}
              className={radioClass}
            />
          </label>
        ))}
      </div>
      <label className="bv-type-label flex flex-col gap-1.5">
        {t("admin.pa.reasonLabel")}
        <textarea
          name="reason"
          required
          minLength={5}
          maxLength={500}
          rows={2}
          className="bv-type-body min-h-12 rounded-lg border border-border-strong bg-surface-raised px-4 py-3 font-normal outline-none focus:border-primary focus:ring-1 focus:ring-primary"
        />
      </label>
      {state.error && (
        <p role="alert" className="text-danger">
          {state.error}
        </p>
      )}
      {state.done && <p className="text-success">{state.done}</p>}
      <button
        disabled={pending || !choice}
        className="self-start inline-flex min-h-12 items-center rounded-lg bg-brand-gradient px-5 font-semibold text-on-gradient hover:opacity-90 disabled:opacity-50"
      >
        {t("admin.decision.save")}
      </button>
    </form>
  );
}
