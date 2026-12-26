"use client";

import { useActionState } from "react";
import { useAdminT } from "@/components/ops/AdminLanguage";
import { mergeVenue, type MergeState } from "./actions";

const field =
  "min-h-12 rounded-lg border border-border-strong bg-surface-raised px-4 py-2 outline-none focus:border-primary focus:ring-1 focus:ring-primary";
const primary =
  "self-start inline-flex min-h-12 items-center rounded-lg bg-brand-gradient px-5 font-semibold text-on-gradient hover:opacity-90 disabled:opacity-50";

/** The reason for the audit log and the one button of the merge (after a fresh code). */
export function MergeForm({ venueId, intoVenueId }: { venueId: string; intoVenueId: string }) {
  const { t } = useAdminT();
  const [state, action, pending] = useActionState(
    mergeVenue.bind(null, venueId, intoVenueId),
    {} as MergeState,
  );
  return (
    <form action={action} className="bv-type-body flex max-w-xl flex-col gap-4">
      <label className="flex flex-col gap-1">
        {t("admin.venueMerge.reason")}
        <input name="reason" required minLength={5} maxLength={500} className={field} />
      </label>
      {state.error && (
        <p role="alert" className="text-danger">
          {state.error}
        </p>
      )}
      <button disabled={pending} className={primary}>
        {t("admin.venueMerge.submit")}
      </button>
    </form>
  );
}
