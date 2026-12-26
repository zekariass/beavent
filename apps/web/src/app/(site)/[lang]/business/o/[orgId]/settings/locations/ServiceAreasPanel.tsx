"use client";

import { useActionState, useTransition } from "react";
import type { Language } from "@beavent/i18n";
import {
  Field,
  FormMessage,
  Section,
  dangerTextButtonClass,
  inputClass,
  listClass,
  secondaryButtonLargeClass,
} from "@/components/business/ui";
import { translator } from "@/lib/i18n";
import { addServiceArea, removeServiceArea, type LocationState } from "./actions";

export interface AreaRow {
  id: string;
  name: string;
  /** Travel fee and time, already worded. */
  detail: string;
}

/** The places a business travels to (at-home services), with the travel fee and time for each. */
export function ServiceAreasPanel({
  language,
  orgId,
  locationId,
  areas,
  areaOptions,
}: {
  language: Language;
  orgId: string;
  locationId: string;
  areas: AreaRow[];
  areaOptions: { id: string; label: string }[];
}) {
  const t = translator(language);
  const [state, action, pending] = useActionState(
    addServiceArea.bind(null, language, orgId, locationId),
    {} as LocationState,
  );
  const [removing, start] = useTransition();
  return (
    <Section title={t("settings.area.title")}>
      <p className="bv-type-body text-fg-muted">{t("settings.area.hint")}</p>
      {areas.length === 0 ? (
        <p className="bv-type-body text-fg-muted">{t("settings.area.none")}</p>
      ) : (
        <ul className={listClass}>
          {areas.map((a) => (
            <li key={a.id} className="flex min-h-14 items-center justify-between gap-4 py-2">
              <span className="flex min-w-0 flex-col">
                <span className="bv-type-body">{a.name}</span>
                <span className="bv-type-caption text-fg-muted">{a.detail}</span>
              </span>
              <button
                type="button"
                disabled={removing}
                onClick={() =>
                  start(() => void removeServiceArea(language, orgId, locationId, a.id))
                }
                className={dangerTextButtonClass}
              >
                {t("settings.area.remove")}
              </button>
            </li>
          ))}
        </ul>
      )}
      <form action={action} className="flex max-w-xl flex-col gap-3">
        <Field label={t("settings.area.name")}>
          <input name="name" required maxLength={120} className={inputClass} />
        </Field>
        <Field label={t("settings.area.subCity")}>
          <select name="adminAreaId" className={inputClass} defaultValue="">
            <option value="">{t("settings.area.anywhere")}</option>
            {areaOptions.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("settings.area.fee")}>
            <input name="fee" inputMode="decimal" defaultValue="0" className={inputClass} />
          </Field>
          <Field label={t("settings.area.minutes")}>
            <input name="minutes" inputMode="numeric" defaultValue="30" className={inputClass} />
          </Field>
        </div>
        <FormMessage error={state.error} done={state.done} />
        <button disabled={pending} className={`${secondaryButtonLargeClass} self-start`}>
          {t("settings.area.add")}
        </button>
      </form>
    </Section>
  );
}
