"use client";

import { useActionState } from "react";
import { setFlag, type FlagState } from "./actions";

export function FlagToggle({ code, enabled }: { code: string; enabled: boolean }) {
  const [state, action, pending] = useActionState(
    setFlag.bind(null, code, !enabled),
    {} as FlagState,
  );
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input
        name="reason"
        placeholder="Reason"
        required
        minLength={5}
        className="bv-type-caption min-h-12 w-48 rounded-lg border border-border-strong bg-surface-raised px-3 outline-none focus:border-primary focus:ring-1 focus:ring-primary"
      />
      <button
        disabled={pending}
        className="bv-type-label inline-flex min-h-12 items-center rounded-lg border border-border-strong bg-surface-raised px-4 font-semibold hover:bg-surface disabled:opacity-50"
      >
        {enabled ? "Turn off" : "Turn on"}
      </button>
      {state.error && (
        <span role="alert" className="bv-type-caption text-danger">
          {state.error}
        </span>
      )}
    </form>
  );
}
