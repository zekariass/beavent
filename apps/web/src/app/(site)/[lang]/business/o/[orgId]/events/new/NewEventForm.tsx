"use client";

import { useActionState } from "react";
import type { Language } from "@beavent/i18n";
import { buttonClass, Field, FormMessage, inputClass } from "@/components/business/ui";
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
    <form action={action} className="flex max-w-2xl flex-col gap-5">
      <Field label={t("portal.events.new.title")} hint={t("portal.events.new.hint")}>
        <input name="title" required minLength={3} maxLength={120} className={inputClass} />
      </Field>
      <Field label={t("portal.events.new.language")}>
        <select name="sourceLanguage" defaultValue={language} className={inputClass}>
          <option value="am">አማርኛ</option>
          <option value="en">English</option>
        </select>
      </Field>
      <Field label={t("portal.events.new.category")}>
        <select name="category" required className={inputClass}>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t("portal.events.new.kind")}>
        <select name="kind" defaultValue="SINGLE" className={inputClass}>
          <option value="SINGLE">{t("portal.events.kind.SINGLE")}</option>
          <option value="MULTI_DAY">{t("portal.events.kind.MULTI_DAY")}</option>
          <option value="RECURRING">{t("portal.events.kind.RECURRING")}</option>
          <option value="TIMED_ENTRY">{t("portal.events.kind.TIMED_ENTRY")}</option>
          <option value="CLASS_SERIES">{t("portal.events.kind.CLASS_SERIES")}</option>
        </select>
      </Field>
      <FormMessage error={state.error} />
      <button disabled={pending} className={`self-start ${buttonClass}`}>
        {t("portal.events.new.submit")}
      </button>
    </form>
  );
}
