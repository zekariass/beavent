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
import { DateInput } from "@/components/business/DateTimeInputs";
import { addClosure, removeClosure, type LocationState } from "./actions";

export interface ClosureRow {
  id: string;
  /** The days it covers, already worded in both calendars. */
  days: string;
  reason?: string;
}

/** Days the location is closed (a holiday, a renovation): the list, and one to add. The venue page shows them. */
export function ClosuresPanel({
  language,
  orgId,
  locationId,
  today,
  closures,
}: {
  language: Language;
  orgId: string;
  locationId: string;
  today: string;
  closures: ClosureRow[];
}) {
  const t = translator(language);
  const [state, action, pending] = useActionState(
    addClosure.bind(null, language, orgId, locationId),
    {} as LocationState,
  );
  const [removing, start] = useTransition();
  return (
    <Section title={t("settings.closure.title")}>
      <p className="bv-type-body text-fg-muted">{t("settings.closure.hint")}</p>
      {closures.length === 0 ? (
        <p className="bv-type-body text-fg-muted">{t("settings.closure.none")}</p>
      ) : (
        <ul className={listClass}>
          {closures.map((c) => (
            <li key={c.id} className="flex min-h-14 items-center justify-between gap-4 py-2">
              <span className="flex min-w-0 flex-col">
                <span className="bv-type-body">{c.days}</span>
                {c.reason ? (
                  <span className="bv-type-caption text-fg-muted">{c.reason}</span>
                ) : null}
              </span>
              <button
                type="button"
                disabled={removing}
                onClick={() => start(() => void removeClosure(language, orgId, locationId, c.id))}
                className={dangerTextButtonClass}
              >
                {t("settings.closure.remove")}
              </button>
            </li>
          ))}
        </ul>
      )}
      <form action={action} className="flex max-w-xl flex-col gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("settings.closure.from")}>
            <DateInput
              language={language}
              name="from"
              required
              min={today}
              className={inputClass}
            />
          </Field>
          <Field label={t("settings.closure.to")} hint={t("settings.closure.toHint")}>
            <DateInput language={language} name="to" min={today} className={inputClass} />
          </Field>
        </div>
        <Field label={t("settings.closure.reason")}>
          <input name="reason" maxLength={200} className={inputClass} />
        </Field>
        <FormMessage error={state.error} done={state.done} />
        <button disabled={pending} className={`${secondaryButtonLargeClass} self-start`}>
          {t("settings.closure.add")}
        </button>
      </form>
    </Section>
  );
}
