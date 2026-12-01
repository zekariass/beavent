"use client";

import { useActionState } from "react";
import { changePolicy, type PolicyState } from "./actions";

const field = "rounded-lg border border-border-strong px-3 py-2";

export function PolicyForm({
  marketCode,
  cause,
  percent,
}: {
  marketCode: string;
  cause: string;
  percent: number;
}) {
  const [state, action, pending] = useActionState(
    changePolicy.bind(null, marketCode, cause),
    {} as PolicyState,
  );
  return (
    <form action={action} className="flex flex-col gap-2 text-sm">
      <label className="flex flex-col gap-1">
        Share of the fee given back (percent)
        <input
          name="percent"
          required
          inputMode="numeric"
          defaultValue={percent}
          className={field}
        />
      </label>
      <label className="flex flex-col gap-1">
        Why (audited)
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
        className="self-start rounded-lg bg-primary px-4 py-2 font-medium text-on-primary hover:bg-primary-pressed disabled:opacity-50"
      >
        Save
      </button>
    </form>
  );
}
