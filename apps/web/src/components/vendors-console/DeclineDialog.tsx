"use client";

import type { Language } from "@beavent/i18n";
import { GuardedDialog, type GuardedState } from "@/components/business/GuardedDialog";
import { Field, inputClass, secondaryButtonClass } from "@/components/business/ui";
import { translator } from "@/lib/i18n";

/** Decline a request with a reason the customer can read. A quote already sent is withdrawn. */
export function DeclineDialog({
  language,
  quoted,
  run,
}: {
  language: Language;
  quoted: boolean;
  run: (form: FormData) => Promise<GuardedState>;
}) {
  const t = translator(language);
  return (
    <GuardedDialog
      language={language}
      trigger={t("vendorConsole.request.decline")}
      triggerClassName={`${secondaryButtonClass} min-h-12 px-5 font-semibold`}
      title={t("vendorConsole.decline.title")}
      description={t(quoted ? "vendorConsole.decline.bodyQuoted" : "vendorConsole.decline.body")}
      submitLabel={t("vendorConsole.decline.confirm")}
      tone="danger"
      run={run}
    >
      <Field
        label={t("vendorConsole.decline.reason")}
        hint={t("vendorConsole.decline.reasonHelper")}
      >
        <textarea name="reason" rows={3} maxLength={500} className={inputClass} />
      </Field>
    </GuardedDialog>
  );
}
