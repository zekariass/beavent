"use client";

import { useActionState } from "react";
import type { Language } from "@beavent/i18n";
import {
  buttonClass,
  ChipGroup,
  Field,
  FormMessage,
  inputClass,
  RadioRows,
} from "@/components/business/ui";
import { translator } from "@/lib/i18n";
import { createEvent, type EventState } from "../actions";

/** The few things an event needs to exist as a draft; everything else is on the next pages. */
export function NewEventForm({
  language,
  orgId,
  categories,
}: {
  language: Language;
  orgId: string;
  categories: { id: string; label: string }[];
}) {
  const t = translator(language);
  const [state, action, pending] = useActionState(
    createEvent.bind(null, language, orgId),
    {} as EventState,
  );
  return (
    <form action={action} className="flex max-w-160 flex-col gap-8">
      <Field label={t("portal.events.new.titleField")} hint={t("portal.events.new.hint")}>
        <input name="title" required minLength={3} maxLength={120} className={inputClass} />
      </Field>
      <ChipGroup
        legend={t("portal.events.new.language")}
        name="sourceLanguage"
        defaultValue={language}
        options={[
          { value: "am", label: "አማርኛ" },
          { value: "en", label: "English" },
        ]}
      />
      <ChipGroup
        legend={t("portal.events.new.category")}
        name="category"
        required
        defaultValue={categories[0]?.id}
        options={categories.map((c) => ({ value: c.id, label: c.label }))}
      />
      <RadioRows
        legend={t("portal.events.new.kind")}
        name="kind"
        defaultValue="SINGLE"
        options={(["SINGLE", "MULTI_DAY", "RECURRING", "TIMED_ENTRY", "CLASS_SERIES"] as const).map(
          (k) => ({
            value: k,
            label: t(`portal.events.kind.${k}`),
            hint: t(`portal.events.kindHint.${k}`),
          }),
        )}
      />
      <FormMessage error={state.error} />
      <button disabled={pending} className={`self-start ${buttonClass}`}>
        {t("portal.events.new.submit")}
      </button>
    </form>
  );
}
