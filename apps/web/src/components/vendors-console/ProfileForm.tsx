"use client";

import type { Schemas } from "@beavent/api-client";
import type { Language } from "@beavent/i18n";
import { useActionState, useState } from "react";
import {
  CheckRows,
  Field,
  FormMessage,
  Section,
  buttonClass,
  inputClass,
  switchClass,
} from "@/components/business/ui";
import { translator } from "@/lib/i18n";
import {
  saveProfile,
  type VendorFormState,
} from "@/app/(site)/[lang]/business/o/[orgId]/vendors/actions";

/** Defaults offered for a business that has not saved its event-services settings yet (it changes them here). */
const DEFAULTS = { eventsPerDay: 1, depositPercent: 30, freeCancelDays: 14, balanceDueDays: 1 };

/**
 * Event-services settings (`vendor.manage`): what the business offers, where it works from, how many events a day and
 * the guest range, and its usual terms (deposit, free-cancellation days, when the rest is due), with one save.
 */
export function ProfileForm({
  language,
  orgId,
  profile,
  categories,
  locations,
}: {
  language: Language;
  orgId: string;
  profile: Schemas["VendorProfile"];
  categories: { code: string; label: string }[];
  locations: { id: string; label: string }[];
}) {
  const t = translator(language);
  const [state, action, pending] = useActionState(
    saveProfile.bind(null, language, orgId),
    {} as VendorFormState,
  );
  const [codes, setCodes] = useState<string[]>(profile.categories.map((c) => c.code));
  const locationId = profile.locationId ?? locations[0]?.id ?? "";
  const number = (value: number | undefined, fallback: number | "") => String(value ?? fallback);
  return (
    <form action={action} className="flex max-w-160 flex-col gap-8">
      <CheckRows
        legend={t("vendorConsole.profile.categories")}
        name="category"
        options={categories.map((c) => ({ value: c.code, label: c.label }))}
        values={codes}
        onChange={(code, checked) =>
          setCodes((now) => (checked ? [...now, code] : now.filter((c) => c !== code)))
        }
      />

      <Section title={t("vendorConsole.profile.capacity")}>
        <div className="flex flex-col gap-4">
          {locations.length > 1 ? (
            <Field label={t("vendorConsole.profile.location")}>
              <select name="locationId" defaultValue={locationId} className={inputClass}>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.label}
                  </option>
                ))}
              </select>
            </Field>
          ) : (
            <input type="hidden" name="locationId" value={locationId} />
          )}
          <Field label={t("vendorConsole.profile.perDay")}>
            <input
              name="eventsPerDay"
              defaultValue={number(profile.eventsPerDay, DEFAULTS.eventsPerDay)}
              inputMode="numeric"
              className={`${inputClass} max-w-32`}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("vendorConsole.profile.minGuests")}>
              <input
                name="minGuests"
                defaultValue={number(profile.minGuests, "")}
                inputMode="numeric"
                className={inputClass}
              />
            </Field>
            <Field label={t("vendorConsole.profile.maxGuests")}>
              <input
                name="maxGuests"
                defaultValue={number(profile.maxGuests, "")}
                inputMode="numeric"
                className={inputClass}
              />
            </Field>
          </div>
        </div>
      </Section>

      <Section title={t("vendorConsole.profile.defaults")}>
        <div className="flex flex-col gap-4">
          <Field
            label={t("vendorConsole.profile.deposit")}
            hint={t("vendorConsole.profile.depositHelper")}
          >
            <input
              name="depositPercent"
              defaultValue={number(profile.depositPercent, DEFAULTS.depositPercent)}
              inputMode="numeric"
              className={`${inputClass} max-w-32`}
            />
          </Field>
          <Field
            label={t("vendorConsole.profile.freeCancel")}
            hint={t("vendorConsole.profile.freeCancelHelper")}
          >
            <input
              name="freeCancelDays"
              defaultValue={number(profile.freeCancelDays, DEFAULTS.freeCancelDays)}
              inputMode="numeric"
              className={`${inputClass} max-w-32`}
            />
          </Field>
          <Field
            label={t("vendorConsole.profile.restDue")}
            hint={t("vendorConsole.profile.restDueHelper")}
          >
            <input
              name="balanceDueDays"
              defaultValue={number(profile.balanceDueDays, DEFAULTS.balanceDueDays)}
              inputMode="numeric"
              className={`${inputClass} max-w-32`}
            />
          </Field>
        </div>
      </Section>

      <label className="flex min-h-14 cursor-pointer items-center justify-between gap-4 border-y border-border py-3">
        <span className="flex flex-col">
          <span className="bv-type-body">{t("vendorConsole.profile.taking")}</span>
          <span className="bv-type-caption text-fg-muted">
            {t("vendorConsole.profile.takingHint")}
          </span>
        </span>
        <input
          type="checkbox"
          name="taking"
          defaultChecked={profile.status !== "PAUSED"}
          className={switchClass}
        />
      </label>

      <FormMessage error={state.error} done={state.done} />
      <button
        disabled={pending || !profile.capabilityEnabled}
        className={`${buttonClass} self-start`}
      >
        {t("vendorConsole.save")}
      </button>
    </form>
  );
}
