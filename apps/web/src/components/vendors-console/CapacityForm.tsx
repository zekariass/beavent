"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import type { Language } from "@beavent/i18n";
import { Field, FormMessage, inputClass, secondaryButtonClass } from "@/components/business/ui";
import { translator } from "@/lib/i18n";
import {
  saveCapacity,
  type VendorFormState,
} from "@/app/(site)/[lang]/business/o/[orgId]/vendors/actions";

/** "Events you can do on one day": a number from 1 to 20. Lowering it below what is booked only stops new bookings. */
export function CapacityForm({
  language,
  orgId,
  eventsPerDay,
  profileHref,
}: {
  language: Language;
  orgId: string;
  eventsPerDay: number;
  profileHref: string;
}) {
  const t = translator(language);
  const [state, action, pending] = useActionState(
    saveCapacity.bind(null, language, orgId),
    {} as VendorFormState,
  );
  const [value, setValue] = useState(String(eventsPerDay));
  const number = Number(value);
  const valid = /^\d+$/.test(value) && number >= 1 && number <= 20;
  return (
    <form action={action} className="flex max-w-xl flex-col gap-3">
      <Field
        label={t("vendorConsole.availability.perDayLabel")}
        hint={t("vendorConsole.availability.perDayHelper", {
          count: valid ? number : eventsPerDay,
        })}
      >
        <input
          name="eventsPerDay"
          value={value}
          onChange={(e) => setValue(e.target.value.replace(/\D/g, "").slice(0, 2))}
          inputMode="numeric"
          aria-invalid={value !== "" && !valid}
          className={`${inputClass} max-w-32`}
        />
      </Field>
      {value !== "" && !valid ? (
        <p role="alert" className="bv-type-label text-danger">
          {t("vendorConsole.availability.perDayInvalid")}
        </p>
      ) : null}
      <FormMessage error={state.error} done={state.done} />
      {state.error === t("vendorConsole.availability.setupFirst") ? (
        <Link href={profileHref} className={`${secondaryButtonClass} self-start`}>
          {t("vendorConsole.availability.openProfile")}
        </Link>
      ) : null}
      <button
        disabled={pending || !valid || number === eventsPerDay}
        className={`${secondaryButtonClass} self-start`}
      >
        {t("vendorConsole.save")}
      </button>
    </form>
  );
}
