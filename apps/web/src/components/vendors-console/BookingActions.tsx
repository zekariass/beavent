"use client";

import type { Language } from "@beavent/i18n";
import { GuardedDialog, type GuardedState } from "@/components/business/GuardedDialog";
import {
  Field,
  buttonClass,
  dangerTextButtonClass,
  inputClass,
} from "@/components/business/ui";
import { translator } from "@/lib/i18n";

/**
 * What a member may do with a booking: record the rest paid directly (it is audited and cannot be undone) and cancel it
 * (everything paid goes back; above the refund threshold the dialog asks for a fresh one-time code first).
 */
export function BookingActions({
  language,
  recordRest,
  cancel,
  restAmount,
  paidAmount,
  customer,
  record,
  cancelBooking,
}: {
  language: Language;
  recordRest: boolean;
  cancel: boolean;
  /** The rest still to pay, written. */
  restAmount: string;
  /** What the customer paid through Beavent, written (it goes back on a cancellation). */
  paidAmount: string;
  customer: string;
  record: (form: FormData) => Promise<GuardedState>;
  cancelBooking: (form: FormData) => Promise<GuardedState>;
}) {
  const t = translator(language);
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
      {recordRest ? (
        <GuardedDialog
          language={language}
          trigger={t("vendorConsole.rest.action")}
          triggerClassName={buttonClass}
          title={t("vendorConsole.rest.title")}
          description={
            <>
              <p>{t("vendorConsole.rest.body", { name: customer, amount: restAmount })}</p>
              <p className="bv-type-caption mt-2">{t("vendorConsole.rest.audit")}</p>
            </>
          }
          submitLabel={t("vendorConsole.rest.confirm")}
          run={record}
        />
      ) : null}
      {cancel ? (
        <GuardedDialog
          language={language}
          trigger={t("vendorConsole.cancel.action")}
          triggerClassName={dangerTextButtonClass}
          title={t("vendorConsole.cancel.title")}
          description={t("vendorConsole.cancel.body", { amount: paidAmount })}
          submitLabel={t("vendorConsole.cancel.confirm")}
          tone="danger"
          stepUpWhy={t("vendorConsole.cancel.stepUp")}
          run={cancelBooking}
        >
          <Field
            label={t("vendorConsole.cancel.reason")}
            hint={t("vendorConsole.cancel.reasonHelper")}
          >
            <textarea name="reason" rows={3} maxLength={500} className={inputClass} />
          </Field>
        </GuardedDialog>
      ) : null}
    </div>
  );
}
