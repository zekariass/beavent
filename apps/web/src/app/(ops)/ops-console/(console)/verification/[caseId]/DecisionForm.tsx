"use client";

import { useActionState } from "react";
import { decide, type DecisionState } from "./actions";

export function DecisionForm({ caseId }: { caseId: string }) {
  const [state, action, pending] = useActionState(decide.bind(null, caseId), {} as DecisionState);
  return (
    <form
      action={action}
      className="flex max-w-xl flex-col gap-3 rounded-lg border border-border p-4"
    >
      <p className="font-medium">Decision</p>
      <div className="flex flex-wrap gap-4 text-sm">
        {[
          ["APPROVE", "Approve"],
          ["REQUEST_INFO", "Ask for more information"],
          ["REJECT", "Reject"],
        ].map(([value, label]) => (
          <label key={value} className="flex items-center gap-1.5">
            <input type="radio" name="decision" value={value} required /> {label}
          </label>
        ))}
      </div>
      <label className="flex flex-col gap-1 text-sm">
        Reason (audited; shown to the organization when rejecting or asking for information)
        <textarea
          name="reason"
          required
          minLength={5}
          maxLength={500}
          rows={3}
          className="min-h-12 rounded-lg border border-border-strong bg-surface-raised px-4 py-2"
        />
      </label>
      {state.error && (
        <p role="alert" className="text-sm text-danger">
          {state.error}
        </p>
      )}
      {state.done && <p className="text-sm text-success">{state.done}</p>}
      <button
        disabled={pending}
        className="self-start inline-flex min-h-12 items-center rounded-lg bg-brand-gradient px-5 font-semibold text-on-gradient hover:opacity-90 disabled:opacity-50"
      >
        Save decision
      </button>
    </form>
  );
}
