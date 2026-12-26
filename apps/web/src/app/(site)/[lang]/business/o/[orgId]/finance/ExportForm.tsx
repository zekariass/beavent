"use client";

import { useActionState, useRef } from "react";
import type { Language } from "@beavent/i18n";
import {
  Field,
  FormMessage,
  inputClass,
  secondaryButtonClass,
  secondaryButtonLargeClass,
} from "@/components/business/ui";
import { useResendWait, waitClock } from "@/components/use-resend-wait";
import { translator } from "@/lib/i18n";
import { exportFinance, type FinanceExportState } from "./export-actions";

/** The spreadsheet of a period: a fresh code first (it holds the business's money), then the file is saved. */
export function ExportForm({
  language,
  orgId,
  from,
  to,
}: {
  language: Language;
  orgId: string;
  from: string;
  to: string;
}) {
  const t = translator(language);
  const form = useRef<HTMLFormElement>(null);
  // A code went to this number a moment ago: the answer says to wait. The wait counts down here and the code is asked
  // for again by itself when it ends.
  const { begin, clear, waiting, seconds } = useResendWait(() => form.current?.requestSubmit());
  const [state, action, pending] = useActionState<FinanceExportState, FormData>(
    async (previous, form) => {
      const next = await exportFinance(language, orgId, from, to, previous, form);
      if (next.challengeId) clear();
      if (next.wait && begin(next.wait)) return {};
      if (next.csv) {
        const url = URL.createObjectURL(new Blob([next.csv], { type: "text/csv;charset=utf-8" }));
        const link = document.createElement("a");
        link.href = url;
        link.download = next.filename ?? "beavent.csv";
        link.click();
        URL.revokeObjectURL(url);
        return {};
      }
      return next;
    },
    {},
  );
  return (
    <details className="self-start">
      <summary className={`${secondaryButtonClass} cursor-pointer list-none`}>
        {t("finance.export")}
      </summary>
      <form ref={form} action={action} className="mt-3 flex max-w-md flex-col gap-3">
        <p className="bv-type-caption text-fg-muted">{t("finance.export.help")}</p>
        {state.challengeId ? (
          <>
            <p role="status" className="bv-type-label">
              {t("events.ops.export.sent", { to: state.sentTo ?? "" })}
            </p>
            <Field label={t("events.ops.export.code")}>
              <input
                name="code"
                required
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{4,8}"
                className={inputClass}
              />
            </Field>
          </>
        ) : null}
        {waiting ? (
          <p role="status" className="bv-type-label bv-numeric text-fg-muted">
            {t("mobile.stepUp.wait", { time: waitClock(seconds) })}
          </p>
        ) : null}
        <FormMessage error={state.error} />
        <button disabled={pending || waiting} className={`self-start ${secondaryButtonLargeClass}`}>
          {state.challengeId ? t("events.ops.export.download") : t("events.ops.export.send")}
        </button>
      </form>
    </details>
  );
}
