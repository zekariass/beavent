"use client";

import { useActionState } from "react";
import type { Language } from "@beavent/i18n";
import {
  CheckBox,
  Field,
  FormMessage,
  buttonClass,
  dangerTextButtonClass,
  inputClass,
} from "@/components/business/ui";
import { translator } from "@/lib/i18n";
import { archiveStaff, saveProfile, type ProfileState } from "./profile-actions";

interface Choice {
  id: string;
  label: string;
}

export function ProfileForm({
  language,
  orgId,
  staffId,
  values,
  locations,
  services,
}: {
  language: Language;
  orgId: string;
  staffId: string;
  values: {
    displayName: string;
    jobTitle: string;
    phone: string;
    email: string;
    bookableOnline: boolean;
    locationIds: string[];
    serviceIds: string[];
  };
  locations: Choice[];
  services: Choice[];
}) {
  const t = translator(language);
  const [state, action, pending] = useActionState(
    saveProfile.bind(null, language, orgId, staffId),
    {} as ProfileState,
  );
  const [gone, archive, archiving] = useActionState(
    () => archiveStaff(language, orgId, staffId),
    {} as ProfileState,
  );
  const checks = (name: string, legend: string, choices: Choice[], chosen: string[]) => (
    <fieldset className="flex flex-col gap-1">
      <legend className="bv-type-label mb-2">{legend}</legend>
      <div className="divide-y divide-border border-y border-border">
        {choices.map((c) => (
          <label
            key={c.id}
            className="flex min-h-12 cursor-pointer items-center justify-between gap-4 py-2"
          >
            <span className="bv-type-body">{c.label}</span>
            <CheckBox name={name} value={c.id} defaultChecked={chosen.includes(c.id)} />
          </label>
        ))}
      </div>
    </fieldset>
  );
  return (
    <section className="flex max-w-xl flex-col gap-4">
      <h2 className="bv-type-title2">{t("catalogue.staff.profile")}</h2>
      <form action={action} className="flex flex-col gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("catalogue.staff.name")}>
            <input
              name="displayName"
              required
              maxLength={80}
              defaultValue={values.displayName}
              className={inputClass}
            />
          </Field>
          <Field label={t("catalogue.staff.jobTitle")}>
            <input
              name="jobTitle"
              maxLength={80}
              defaultValue={values.jobTitle}
              className={inputClass}
            />
          </Field>
          <Field label={t("catalogue.staff.phone")}>
            <input
              name="phone"
              type="tel"
              inputMode="tel"
              defaultValue={values.phone}
              className={inputClass}
            />
          </Field>
          <Field label={t("catalogue.staff.email")}>
            <input name="email" type="email" defaultValue={values.email} className={inputClass} />
          </Field>
        </div>
        <label className="flex min-h-12 cursor-pointer items-center justify-between gap-4">
          <span className="bv-type-body">{t("catalogue.staff.online")}</span>
          <CheckBox name="bookableOnline" defaultChecked={values.bookableOnline} />
        </label>
        {checks("locationIds", t("catalogue.staff.locations"), locations, values.locationIds)}
        {services.length > 0
          ? checks("serviceIds", t("catalogue.staff.services"), services, values.serviceIds)
          : null}
        <FormMessage error={state.error} done={state.done} />
        <button disabled={pending} className={`self-start ${buttonClass}`}>
          {t("catalogue.staff.save")}
        </button>
      </form>
      <form action={archive} className="flex flex-col gap-2 border-t border-border pt-4">
        <p className="bv-type-caption text-fg-muted">{t("catalogue.staff.archiveHint")}</p>
        <FormMessage error={gone.error} />
        <button disabled={archiving} className={`self-start ${dangerTextButtonClass}`}>
          {t("catalogue.staff.archive")}
        </button>
      </form>
    </section>
  );
}
