"use client";

import { useActionState } from "react";
import type { Language } from "@beavent/i18n";
import {
  Field,
  FormMessage,
  buttonClass,
  dangerTextButtonClass,
  inputClass,
  secondaryButtonClass,
} from "@/components/business/ui";
import { translator } from "@/lib/i18n";
import { DateInput } from "@/components/business/DateTimeInputs";
import { addTimeOff, cancelTimeOff, decideTimeOff, type TimeOffState } from "./actions";

const KINDS = ["ANNUAL", "SICK", "UNPAID", "TRAINING", "PUBLIC_HOLIDAY", "OTHER"] as const;

export function AddTimeOffForm({
  language,
  orgId,
  staff,
  today,
}: {
  language: Language;
  orgId: string;
  staff: { id: string; name: string }[];
  today: string;
}) {
  const t = translator(language);
  const [state, action, pending] = useActionState(
    addTimeOff.bind(null, language, orgId),
    {} as TimeOffState,
  );
  return (
    <form action={action} className="flex max-w-xl flex-col gap-4">
      <h2 className="bv-type-title2">{t("catalogue.timeOff.new")}</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("catalogue.timeOff.staff")}>
          <select name="staffId" required className={inputClass}>
            {staff.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("catalogue.timeOff.kind")}>
          <select name="kind" defaultValue="ANNUAL" className={inputClass}>
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`catalogue.timeOff.kind.${k}`)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("catalogue.timeOff.from")}>
          <DateInput
            language={language}
            name="from"
            required
            defaultValue={today}
            className={inputClass}
          />
        </Field>
        <Field label={t("catalogue.timeOff.to")}>
          <DateInput
            language={language}
            name="to"
            required
            defaultValue={today}
            className={inputClass}
          />
        </Field>
      </div>
      <Field label={t("catalogue.timeOff.reason")}>
        <input name="reason" maxLength={300} className={inputClass} />
      </Field>
      <FormMessage error={state.error} done={state.done} />
      <button disabled={pending} className={`self-start ${buttonClass}`}>
        {t("catalogue.timeOff.add")}
      </button>
    </form>
  );
}

/** What can be done with one entry: answer a request, or cancel one that has not ended. */
export function TimeOffActions({
  language,
  orgId,
  timeOffId,
  status,
}: {
  language: Language;
  orgId: string;
  timeOffId: string;
  status: string;
}) {
  const t = translator(language);
  const [approved, approve, approving] = useActionState(
    () => decideTimeOff(language, orgId, timeOffId, "APPROVE"),
    {} as TimeOffState,
  );
  const [declined, decline, declining] = useActionState(
    () => decideTimeOff(language, orgId, timeOffId, "REJECT"),
    {} as TimeOffState,
  );
  const [cancelled, cancel, cancelling] = useActionState(
    () => cancelTimeOff(language, orgId, timeOffId),
    {} as TimeOffState,
  );
  const error = approved.error ?? declined.error ?? cancelled.error;
  return (
    <div className="flex flex-col items-start gap-1">
      <div className="flex flex-wrap items-center gap-2">
        {status === "REQUESTED" ? (
          <>
            <form action={approve}>
              <button disabled={approving} className={secondaryButtonClass}>
                {t("catalogue.timeOff.approve")}
              </button>
            </form>
            <form action={decline}>
              <button disabled={declining} className={secondaryButtonClass}>
                {t("catalogue.timeOff.reject")}
              </button>
            </form>
          </>
        ) : null}
        {status === "REQUESTED" || status === "APPROVED" ? (
          <form action={cancel}>
            <button disabled={cancelling} className={dangerTextButtonClass}>
              {t("catalogue.timeOff.cancel")}
            </button>
          </form>
        ) : null}
      </div>
      <FormMessage error={error} />
    </div>
  );
}
