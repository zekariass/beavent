"use client";

import { useActionState } from "react";
import { useAdminT } from "@/components/ops/AdminLanguage";
import { goLive, suspend, type ProviderState } from "./actions";

const field =
  "min-h-12 rounded-lg border border-border-strong bg-surface-raised px-4 py-2 outline-none focus:border-primary focus:ring-1 focus:ring-primary";

function Result({ state }: { state: ProviderState }) {
  return (
    <>
      {state.error && (
        <p role="alert" className="text-danger">
          {state.error}
        </p>
      )}
      {state.done && (
        <p role="status" className="text-success">
          {state.done}
        </p>
      )}
    </>
  );
}

/** Making the provider live: every check has passed; the evidence says what the live test was. */
export function GoLiveForm() {
  const { t } = useAdminT();
  const [state, action, pending] = useActionState(goLive, {} as ProviderState);
  return (
    <form action={action} className="bv-type-body flex max-w-xl flex-col gap-3">
      <label className="flex flex-col gap-1">
        {t("admin.provider.evidence")}
        <textarea
          name="evidence"
          required
          minLength={10}
          maxLength={1000}
          rows={3}
          className={field}
        />
      </label>
      <Result state={state} />
      <button
        disabled={pending}
        className="self-start inline-flex min-h-12 items-center rounded-lg bg-brand-gradient px-5 font-semibold text-on-gradient hover:opacity-90 disabled:opacity-50"
      >
        {t("admin.provider.goLiveBtn")}
      </button>
    </form>
  );
}

/** Stops new online payments through the provider (an outage, a dispute with it). */
export function SuspendForm() {
  const { t } = useAdminT();
  const [state, action, pending] = useActionState(suspend, {} as ProviderState);
  return (
    <form action={action} className="bv-type-body flex max-w-xl flex-col gap-3">
      <label className="flex flex-col gap-1">
        {t("admin.provider.why")}
        <input name="reason" required minLength={3} maxLength={500} className={field} />
      </label>
      <Result state={state} />
      <button
        disabled={pending}
        className="self-start inline-flex min-h-12 items-center rounded-lg bg-danger px-5 font-semibold text-on-danger hover:opacity-90 disabled:opacity-50"
      >
        {t("admin.provider.stopBtn")}
      </button>
    </form>
  );
}
