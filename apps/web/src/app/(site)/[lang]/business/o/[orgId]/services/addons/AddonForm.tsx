"use client";

import Link from "next/link";
import { useActionState } from "react";
import {
  Field,
  FormMessage,
  buttonClass,
  dangerTextButtonClass,
  inputClass,
  textButtonClass,
} from "@/components/business/ui";
import { translator } from "@/lib/i18n";
import type { Language } from "@beavent/i18n";
import { archiveAddon, saveAddon, type AddonState } from "./actions";

export interface AddonValues {
  id: string;
  nameAm: string;
  nameEn: string;
  price: string;
  duration: number;
}

/** One form for a new add-on and for changing one; changing also offers to take it off the menu. */
export function AddonForm({
  language,
  orgId,
  addon,
  closeHref,
}: {
  language: Language;
  orgId: string;
  addon?: AddonValues;
  closeHref: string;
}) {
  const t = translator(language);
  const [state, action, pending] = useActionState(
    saveAddon.bind(null, language, orgId, addon?.id ?? null),
    {} as AddonState,
  );
  const [gone, remove, removing] = useActionState(
    archiveAddon.bind(null, language, orgId, addon?.id ?? ""),
    {} as AddonState,
  );
  return (
    <section className="flex max-w-xl flex-col gap-4">
      <h2 className="bv-type-title2">{addon ? t("catalogue.addons.edit") : t("catalogue.addons.new")}</h2>
      <form key={addon?.id ?? "new"} action={action} className="flex flex-col gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("catalogue.addons.nameEn")}>
            <input name="nameEn" defaultValue={addon?.nameEn} maxLength={80} className={inputClass} />
          </Field>
          <Field label={t("catalogue.addons.nameAm")}>
            <input name="nameAm" defaultValue={addon?.nameAm} maxLength={80} className={inputClass} />
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("catalogue.addons.price")}>
            <input
              name="price"
              required
              inputMode="decimal"
              defaultValue={addon?.price}
              className={inputClass}
            />
          </Field>
          <Field label={t("catalogue.addons.duration")}>
            <input
              name="duration"
              type="number"
              min={0}
              max={480}
              step={5}
              defaultValue={addon?.duration ?? 0}
              className={inputClass}
            />
          </Field>
        </div>
        <FormMessage error={state.error} done={state.done} />
        <div className="flex flex-wrap items-center gap-3">
          <button disabled={pending} className={buttonClass}>
            {addon ? t("catalogue.addons.save") : t("catalogue.addons.add")}
          </button>
          {addon ? (
            <Link href={closeHref} className={textButtonClass}>
              {t("catalogue.common.cancel")}
            </Link>
          ) : null}
        </div>
      </form>
      {addon ? (
        <form action={remove} className="flex flex-col gap-2 border-t border-border pt-4">
          <p className="bv-type-caption text-fg-muted">{t("catalogue.addons.archiveHint")}</p>
          <FormMessage error={gone.error} done={gone.done} />
          <button disabled={removing} className={`self-start ${dangerTextButtonClass}`}>
            {t("catalogue.addons.archive")}
          </button>
        </form>
      ) : null}
    </section>
  );
}
