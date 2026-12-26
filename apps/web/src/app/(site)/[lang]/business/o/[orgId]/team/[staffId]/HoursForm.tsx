"use client";

import { useActionState } from "react";
import type { Language } from "@beavent/i18n";
import { DateInput, TimeInput } from "@/components/business/DateTimeInputs";
import {
  Field,
  FormMessage,
  inputBaseClass,
  inputClass,
  secondaryButtonLargeClass,
} from "@/components/business/ui";
import { saveHours, type FormState } from "../actions";

export interface DayHours {
  day: number;
  label: string;
  intervals: { startsAt: string; endsAt: string }[];
}

export function HoursForm({
  language,
  orgId,
  staffId,
  effectiveFrom,
  locations,
  days,
  labels,
}: {
  language: Language;
  orgId: string;
  staffId: string;
  effectiveFrom: string;
  locations: { id: string; label: string }[];
  days: DayHours[];
  labels: { from: string; dayOff: string; save: string; location: string };
}) {
  const [state, action, pending] = useActionState(
    saveHours.bind(null, language, orgId, staffId),
    {} as FormState,
  );
  const time = `${inputBaseClass} w-32`;
  return (
    <form action={action} className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={labels.from}>
          <DateInput
            language={language}
            name="effectiveFrom"
            required
            defaultValue={effectiveFrom}
            className={inputClass}
          />
        </Field>
        <Field label={labels.location}>
          <select name="locationId" className={inputClass}>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <div className="max-w-full overflow-x-auto">
        <table className="text-sm">
          <tbody>
            {days.map((d) => (
              <tr key={d.day} className="align-top">
                <td className="py-1 pe-3 pt-4">{d.label}</td>
                {[1, 2].map((n) => (
                  <td key={n} className="py-1 pe-2">
                    <div className="flex items-start">
                      <div className="flex flex-col gap-1">
                        <TimeInput
                          quiet
                          language={language}
                          name={`start-${d.day}-${n}`}
                          defaultValue={d.intervals[n - 1]?.startsAt ?? ""}
                          className={time}
                        />
                      </div>
                      <span className="px-1 pt-3">–</span>
                      <div className="flex flex-col gap-1">
                        <TimeInput
                          quiet
                          language={language}
                          name={`end-${d.day}-${n}`}
                          defaultValue={d.intervals[n - 1]?.endsAt ?? ""}
                          className={time}
                        />
                      </div>
                    </div>
                  </td>
                ))}
                <td className="pt-4">
                  <label className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      name={`off-${d.day}`}
                      defaultChecked={d.intervals.length === 0}
                    />{" "}
                    {labels.dayOff}
                  </label>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <FormMessage error={state.error} done={state.done} />
      <button disabled={pending} className={`${secondaryButtonLargeClass} self-start`}>
        {labels.save}
      </button>
    </form>
  );
}
