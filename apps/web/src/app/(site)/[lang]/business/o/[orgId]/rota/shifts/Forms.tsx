"use client";

import { useActionState } from "react";
import type { Language } from "@beavent/i18n";
import {
  Field,
  FormMessage,
  buttonClass,
  dangerTextButtonClass,
  inputClass,
} from "@/components/business/ui";
import { translator } from "@/lib/i18n";
import { DateInput, TimeInput } from "@/components/business/DateTimeInputs";
import { addShift, cancelShift, type ShiftState } from "./actions";

export function AddShiftForm({
  language,
  orgId,
  staff,
  locations,
  day,
}: {
  language: Language;
  orgId: string;
  staff: { id: string; name: string }[];
  locations: { id: string; name: string }[];
  day: string;
}) {
  const t = translator(language);
  const [state, action, pending] = useActionState(
    addShift.bind(null, language, orgId),
    {} as ShiftState,
  );
  return (
    <form action={action} className="flex max-w-xl flex-col gap-4">
      <h2 className="bv-type-title2">{t("catalogue.shifts.new")}</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("catalogue.shifts.staff")}>
          <select name="staffId" required className={inputClass}>
            {staff.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        {locations.length > 1 ? (
          <Field label={t("catalogue.shifts.location")}>
            <select name="locationId" required className={inputClass}>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </Field>
        ) : (
          <input type="hidden" name="locationId" value={locations[0]?.id ?? ""} />
        )}
        <Field label={t("catalogue.shifts.date")}>
          <DateInput
            language={language}
            name="date"
            required
            defaultValue={day}
            className={inputClass}
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("catalogue.shifts.start")}>
            <TimeInput
              language={language}
              name="start"
              required
              defaultValue="09:00"
              className={inputClass}
            />
          </Field>
          <Field label={t("catalogue.shifts.end")}>
            <TimeInput
              language={language}
              name="end"
              required
              defaultValue="17:00"
              className={inputClass}
            />
          </Field>
        </div>
      </div>
      <Field label={t("catalogue.shifts.note")}>
        <input name="note" maxLength={200} className={inputClass} />
      </Field>
      <FormMessage error={state.error} done={state.done} />
      <button disabled={pending} className={`self-start ${buttonClass}`}>
        {t("catalogue.shifts.add")}
      </button>
    </form>
  );
}

export function CancelShiftForm({
  language,
  orgId,
  shiftId,
}: {
  language: Language;
  orgId: string;
  shiftId: string;
}) {
  const t = translator(language);
  const [state, action, pending] = useActionState(
    () => cancelShift(language, orgId, shiftId),
    {} as ShiftState,
  );
  return (
    <form action={action} className="flex flex-col items-start gap-1">
      <FormMessage error={state.error} />
      <button disabled={pending} className={dangerTextButtonClass}>
        {t("catalogue.shifts.cancel")}
      </button>
    </form>
  );
}
