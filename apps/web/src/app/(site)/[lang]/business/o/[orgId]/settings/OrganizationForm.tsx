"use client";

import { useActionState } from "react";
import { Field, FormMessage, Section, buttonClass, inputClass } from "@/components/business/ui";
import type { Language } from "@beavent/i18n";
import { translator } from "@/lib/i18n";
import { saveOrganization, type SettingsState } from "./actions";

export interface OrganizationInitial {
  displayName: string;
  descriptionAm: string;
  descriptionEn: string;
  contactEmail: string;
  contactPhone: string;
  websiteUrl: string;
}

/** The business's name, what it says about itself in each language, and how people reach it. */
export function OrganizationForm({
  language,
  orgId,
  initial,
}: {
  language: Language;
  orgId: string;
  initial: OrganizationInitial;
}) {
  const t = translator(language);
  const [state, action, pending] = useActionState(
    saveOrganization.bind(null, language, orgId),
    {} as SettingsState,
  );
  return (
    <form action={action} className="flex flex-col gap-4">
      <Section title={t("settings.org.title")}>
        <Field label={t("settings.org.name")}>
          <input
            name="displayName"
            required
            minLength={2}
            maxLength={120}
            defaultValue={initial.displayName}
            className={inputClass}
          />
        </Field>
        <Field label={t("settings.org.descriptionAm")} hint={t("settings.org.descriptionHint")}>
          <textarea
            name="description_am"
            lang="am"
            rows={3}
            maxLength={5000}
            defaultValue={initial.descriptionAm}
            className={inputClass}
          />
        </Field>
        <Field label={t("settings.org.descriptionEn")}>
          <textarea
            name="description_en"
            lang="en"
            rows={3}
            maxLength={5000}
            defaultValue={initial.descriptionEn}
            className={inputClass}
          />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("settings.org.phone")}>
            <input
              name="contactPhone"
              type="tel"
              inputMode="tel"
              autoComplete="off"
              defaultValue={initial.contactPhone}
              className={inputClass}
            />
          </Field>
          <Field label={t("settings.org.email")}>
            <input
              name="contactEmail"
              type="email"
              defaultValue={initial.contactEmail}
              className={inputClass}
            />
          </Field>
        </div>
        <Field label={t("settings.org.website")}>
          <input
            name="websiteUrl"
            type="url"
            inputMode="url"
            placeholder="https://"
            defaultValue={initial.websiteUrl}
            className={inputClass}
          />
        </Field>
      </Section>
      <FormMessage error={state.error} done={state.done} />
      <button disabled={pending} className={`${buttonClass} self-start`}>
        {t("settings.save")}
      </button>
    </form>
  );
}
