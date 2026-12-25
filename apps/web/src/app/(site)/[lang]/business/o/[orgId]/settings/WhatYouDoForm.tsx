"use client";

import { useActionState, useState } from "react";
import {
  CheckRows,
  FormMessage,
  Notice,
  secondaryButtonLargeClass,
} from "@/components/business/ui";
import type { Language } from "@beavent/i18n";
import { translator } from "@/lib/i18n";
import { saveWhatYouDo, type SettingsState } from "./actions";

export const DOES = ["APPOINTMENTS", "EVENTS", "VENDOR"] as const;
export type Does = (typeof DOES)[number];

/**
 * What the business does on Beavent: the same three choices as sign-up. Switching a part off hides its pages (the
 * words say what that does before it is saved); switching one on says what to set up next.
 */
export function WhatYouDoForm({
  language,
  orgId,
  current,
}: {
  language: Language;
  orgId: string;
  /** The parts that are on now (the other capabilities staff may have switched on are kept by the server). */
  current: readonly Does[];
}) {
  const t = translator(language);
  const [state, action, pending] = useActionState(
    saveWhatYouDo.bind(null, language, orgId),
    {} as SettingsState,
  );
  const [chosen, setChosen] = useState<readonly Does[]>(current);
  const turnedOff = DOES.filter((d) => current.includes(d) && !chosen.includes(d));
  const turnedOn = DOES.filter((d) => !current.includes(d) && chosen.includes(d));
  return (
    <form action={action} className="flex flex-col gap-4">
      <CheckRows
        legend={t("settings.does.title")}
        hint={t("settings.does.hint")}
        name="does"
        values={chosen}
        onChange={(value, checked) =>
          setChosen((now) =>
            checked ? [...now, value as Does] : now.filter((d) => d !== (value as Does)),
          )
        }
        options={[
          {
            value: "APPOINTMENTS",
            label: t("portal.onboarding.does.appointments"),
            hint: t("portal.onboarding.does.appointmentsHint"),
          },
          {
            value: "EVENTS",
            label: t("portal.onboarding.does.events"),
            hint: t("portal.onboarding.does.eventsHint"),
          },
          {
            value: "VENDOR",
            label: t("portal.onboarding.does.vendor"),
            hint: t("portal.onboarding.does.vendorHint"),
          },
        ]}
      />
      {turnedOff.map((d) => (
        <Notice key={`off-${d}`} tone="warning">
          {t(`settings.does.off.${d}`)}
        </Notice>
      ))}
      {turnedOn.map((d) => (
        <Notice key={`on-${d}`}>{t(`settings.does.on.${d}`)}</Notice>
      ))}
      <FormMessage error={state.error} done={state.done} />
      <button disabled={pending} className={`${secondaryButtonLargeClass} self-start`}>
        {t("settings.save")}
      </button>
    </form>
  );
}
