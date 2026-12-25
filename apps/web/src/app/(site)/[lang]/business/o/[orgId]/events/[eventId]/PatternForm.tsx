"use client";

import { DateInput, TimeInput } from "@/components/business/DateTimeInputs";
import { useActionState, useState } from "react";
import type { Language } from "@beavent/i18n";
import { buttonClass, Field, FormMessage, inputClass } from "@/components/business/ui";
import { translator } from "@/lib/i18n";
import { savePattern, type EventState } from "../actions";
import { Repeater } from "./Repeater";

const WEEKDAYS = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const;

export interface PatternInitial {
  frequency: "DAILY" | "WEEKLY" | "MONTHLY";
  interval: string;
  weekdays: string[];
  startsOn: string;
  ends: "until" | "count";
  until: string;
  count: string;
  skip: string[];
  startTime: string;
  durationMinutes: string;
  doorsBeforeMinutes: string;
  closesAt: string;
  slotMinutes: string;
  timezone: string;
}

/**
 * How a recurring or timed-entry event repeats. Saving makes every date at once, so the page shows what was made
 * under the form; saving again replaces them until the event is published.
 */
export function PatternForm({
  language,
  orgId,
  eventId,
  kind,
  initial,
  locked,
}: {
  language: Language;
  orgId: string;
  eventId: string;
  kind: "RECURRING" | "TIMED_ENTRY";
  initial: PatternInitial;
  locked: boolean;
}) {
  const t = translator(language);
  const timed = kind === "TIMED_ENTRY";
  const [state, action, pending] = useActionState(
    savePattern.bind(null, language, orgId, eventId),
    {} as EventState,
  );
  const [frequency, setFrequency] = useState(initial.frequency);
  const [ends, setEnds] = useState(initial.ends);
  return (
    <form action={action} className="flex max-w-2xl flex-col gap-5">
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="timezone" value={initial.timezone} />
      <p className="bv-type-caption text-fg-muted">
        {t("portal.events.pattern.intro")} {t("portal.events.schedule.zone")}
      </p>
      <fieldset disabled={locked} className="flex flex-col gap-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("portal.events.pattern.frequency")}>
            <select
              name="frequency"
              value={frequency}
              onChange={(e) => setFrequency(e.target.value as typeof frequency)}
              className={inputClass}
            >
              {(["DAILY", "WEEKLY", "MONTHLY"] as const).map((f) => (
                <option key={f} value={f}>
                  {t(`portal.events.pattern.${f}`)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("portal.events.pattern.interval")}>
            <input
              type="number"
              name="interval"
              min={1}
              max={12}
              defaultValue={initial.interval}
              className={inputClass}
            />
          </Field>
        </div>
        {frequency === "WEEKLY" ? (
          <fieldset className="flex flex-col gap-1">
            <legend className="bv-type-label mb-1">{t("portal.events.pattern.weekdays")}</legend>
            <div className="flex flex-wrap gap-x-5">
              {WEEKDAYS.map((d) => (
                <label key={d} className="flex min-h-11 items-center gap-2">
                  <input
                    type="checkbox"
                    name="weekday"
                    value={d}
                    defaultChecked={initial.weekdays.includes(d)}
                    className="size-5 accent-primary"
                  />
                  <span className="bv-type-body">{t(`portal.events.pattern.weekday.${d}`)}</span>
                </label>
              ))}
            </div>
          </fieldset>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("portal.events.pattern.startsOn")}>
            <DateInput
              language={language}
              name="startsOn"
              required
              defaultValue={initial.startsOn}
              className={inputClass}
            />
          </Field>
          <Field
            label={t(timed ? "portal.events.pattern.opens" : "portal.events.pattern.startTime")}
          >
            <TimeInput
              language={language}
              name="startTime"
              required
              defaultValue={initial.startTime}
              className={inputClass}
            />
          </Field>
        </div>
        {timed ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("portal.events.pattern.closes")}>
              <TimeInput
                language={language}
                name="closesAt"
                required
                defaultValue={initial.closesAt}
                className={inputClass}
              />
            </Field>
            <Field label={t("portal.events.pattern.slot")}>
              <input
                type="number"
                name="slotMinutes"
                required
                min={5}
                max={240}
                defaultValue={initial.slotMinutes}
                className={inputClass}
              />
            </Field>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("portal.events.pattern.duration")}>
              <input
                type="number"
                name="durationMinutes"
                required
                min={15}
                max={1440}
                defaultValue={initial.durationMinutes}
                className={inputClass}
              />
            </Field>
            <Field label={t("portal.events.pattern.doors")}>
              <input
                type="number"
                name="doorsBeforeMinutes"
                min={0}
                max={600}
                defaultValue={initial.doorsBeforeMinutes}
                className={inputClass}
              />
            </Field>
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("portal.events.pattern.ends")}>
            <select
              name="ends"
              value={ends}
              onChange={(e) => setEnds(e.target.value as typeof ends)}
              className={inputClass}
            >
              <option value="until">{t("portal.events.pattern.endsUntil")}</option>
              <option value="count">{t("portal.events.pattern.endsCount")}</option>
            </select>
          </Field>
          {ends === "until" ? (
            <Field label={t("portal.events.pattern.until")}>
              <DateInput
                language={language}
                name="until"
                required
                defaultValue={initial.until}
                className={inputClass}
              />
            </Field>
          ) : (
            <Field label={t("portal.events.pattern.count")}>
              <input
                type="number"
                name="count"
                required
                min={1}
                max={366}
                defaultValue={initial.count}
                className={inputClass}
              />
            </Field>
          )}
        </div>
        <Repeater
          group="skip"
          title={t("portal.events.pattern.skip")}
          initial={initial.skip.map((date) => ({ date }))}
          addLabel={t("portal.events.content.add")}
          removeLabel={t("portal.events.content.remove")}
          fields={[{ key: "date", label: t("portal.events.pattern.skipDate"), inputType: "date" }]}
        />
      </fieldset>
      {locked ? (
        <p className="bv-type-caption text-fg-muted">{t("portal.events.pattern.locked")}</p>
      ) : null}
      <FormMessage error={state.error} done={state.done} />
      {locked ? null : (
        <button disabled={pending} className={`self-start ${buttonClass}`}>
          {t("portal.events.save")}
        </button>
      )}
    </form>
  );
}
