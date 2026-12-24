"use client";

import { useActionState } from "react";
import type { Language } from "@beavent/i18n";
import {
  Field,
  FormMessage,
  dangerTextButtonClass,
  inputClass,
  secondaryButtonClass,
  textButtonClass,
} from "@/components/business/ui";
import { translator } from "@/lib/i18n";
import { deleteSection, renameSection, type FormState } from "./actions";

/** Under a section's heading: rename it (name in each language) or delete it. */
export function SectionEdit({
  language,
  orgId,
  groupId,
  sortOrder,
  name,
}: {
  language: Language;
  orgId: string;
  groupId: string;
  sortOrder: number;
  name: Record<string, string>;
}) {
  const t = translator(language);
  const [state, action, pending] = useActionState(
    renameSection.bind(null, language, orgId, groupId, sortOrder),
    {} as FormState,
  );
  const [gone, remove, removing] = useActionState(
    () => deleteSection(language, orgId, groupId),
    {} as FormState,
  );
  return (
    <details className="group">
      <summary className={`${textButtonClass} cursor-pointer list-none`}>
        {t("catalogue.groups.edit")}
      </summary>
      <div className="mt-3 flex max-w-xl flex-col gap-3">
        <form action={action} className="flex flex-col gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t("catalogue.groups.nameEn")}>
              <input name="name_en" defaultValue={name.en} maxLength={80} className={inputClass} />
            </Field>
            <Field label={t("catalogue.groups.nameAm")}>
              <input name="name_am" defaultValue={name.am} maxLength={80} className={inputClass} />
            </Field>
          </div>
          <FormMessage error={state.error} done={state.done} />
          <button disabled={pending} className={`self-start ${secondaryButtonClass}`}>
            {t("catalogue.groups.save")}
          </button>
        </form>
        <form action={remove} className="flex flex-col gap-1">
          <FormMessage error={gone.error} done={gone.done} />
          <button disabled={removing} className={`self-start ${dangerTextButtonClass}`}>
            {t("catalogue.groups.delete")}
          </button>
        </form>
      </div>
    </details>
  );
}
