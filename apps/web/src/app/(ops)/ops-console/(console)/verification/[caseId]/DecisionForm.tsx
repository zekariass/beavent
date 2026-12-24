"use client";

import { useActionState, useState } from "react";
import { radioClass } from "@/components/business/ui";
import { useAdminT } from "@/components/ops/AdminLanguage";
import { decide, type DecisionState } from "./actions";

export function DecisionForm({ caseId }: { caseId: string }) {
  const { t } = useAdminT();
  const [state, action, pending] = useActionState(decide.bind(null, caseId), {} as DecisionState);
  const [choice, setChoice] = useState("");
  return (
    <form action={action} className="flex max-w-3xl flex-col gap-6">
      <fieldset className="flex flex-col">
        <legend className="bv-type-title2 mb-2">{t("admin.decision.title")}</legend>
        {[
          ["APPROVE", t("admin.verification.approve")],
          ["REQUEST_INFO", t("admin.verification.requestInfo")],
          ["REJECT", t("admin.verification.reject")],
        ].map(([value, label]) => (
          <label
            key={value}
            className="flex min-h-14 cursor-pointer items-center justify-between gap-4 border-b border-border first:border-t-0"
          >
            <span className="bv-type-body">{label}</span>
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
      </fieldset>
      <label className="bv-type-label flex flex-col gap-1.5">
        {t("admin.verification.reasonLabel")}
        <textarea
          name="reason"
          required
          minLength={5}
          maxLength={500}
          rows={3}
          className="bv-type-body min-h-12 rounded-lg border border-border-strong bg-surface-raised px-4 py-3 outline-none focus:border-primary focus:ring-1 focus:ring-primary"
        />
      </label>
      {state.error && (
        <p role="alert" className="bv-type-label text-danger">
          {state.error}
        </p>
      )}
      {state.done && <p className="bv-type-label text-success">{state.done}</p>}
      <button
        disabled={pending || !choice}
        className="self-start inline-flex min-h-12 items-center rounded-lg bg-brand-gradient px-5 font-semibold text-on-gradient hover:opacity-90 disabled:opacity-50"
      >
        {t("admin.decision.save")}
      </button>
    </form>
  );
}
