"use client";

import { useActionState } from "react";
import { useAdminT } from "@/components/ops/AdminLanguage";
import { DateInput } from "@/components/business/DateTimeInputs";
import { resolveException, uploadStatement, type ReconState } from "./actions";
import { secondaryButtonLargeClass } from "@/components/business/ui";

const field =
  "min-h-12 rounded-lg border border-border-strong bg-surface-raised px-4 py-2 outline-none focus:border-primary focus:ring-1 focus:ring-primary";
const button =
  "self-start inline-flex min-h-12 items-center rounded-lg bg-brand-gradient px-5 font-semibold text-on-gradient hover:opacity-90 disabled:opacity-50";

function Result({ state }: { state: ReconState }) {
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

/** A statement for some days of one provider account, as a CSV file. */
export function UploadForm({
  accounts,
}: {
  accounts: { id: string; provider: string; name: string; environment: string }[];
}) {
  const { t, language } = useAdminT();
  const [state, action, pending] = useActionState(uploadStatement, {} as ReconState);
  return (
    <form action={action} className="bv-type-body flex max-w-xl flex-col gap-3">
      <label className="flex flex-col gap-1">
        {t("admin.recon.account")}
        <select name="account" required className={field}>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.provider} · {a.name} · {a.environment}
            </option>
          ))}
        </select>
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1">
          {t("admin.recon.firstDay")}
          <DateInput language={language} name="from" required className={field} />
        </label>
        <label className="flex flex-col gap-1">
          {t("admin.recon.lastDay")}
          <DateInput language={language} name="to" required className={field} />
        </label>
        <label className="flex flex-col gap-1">
          {t("admin.recon.opening")}
          <input name="opening" inputMode="decimal" className={field} />
        </label>
        <label className="flex flex-col gap-1">
          {t("admin.recon.closing")}
          <input name="closing" inputMode="decimal" className={field} />
        </label>
      </div>
      <label className="flex flex-col gap-1">
        {t("admin.recon.file")}
        <input
          type="file"
          name="file"
          accept=".csv,text/csv,text/plain"
          required
          className={field}
        />
      </label>
      <Result state={state} />
      <button disabled={pending} className={button}>
        {t("admin.recon.import")}
      </button>
    </form>
  );
}

/** Why an exception is fine; kept with who wrote it. */
export function ResolveForm({
  statementId,
  lineId,
  attemptId,
}: {
  statementId: string;
  lineId: string | null;
  attemptId: string | null;
}) {
  const { t } = useAdminT();
  const [state, action, pending] = useActionState(
    resolveException.bind(null, statementId, lineId, attemptId),
    {} as ReconState,
  );
  return (
    <form action={action} className="bv-type-body flex max-w-xl flex-col gap-3">
      <label className="flex flex-col gap-1">
        {t("admin.recon.why")}
        <input name="note" required minLength={3} maxLength={500} className={field} />
      </label>
      <Result state={state} />
      <button disabled={pending} className={`${secondaryButtonLargeClass} self-start`}>
        {t("admin.recon.markExplained")}
      </button>
    </form>
  );
}
