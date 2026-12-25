"use client";

import { useActionState, useState } from "react";
import type { Language } from "@beavent/i18n";
import {
  CheckBox,
  Field,
  FormMessage,
  RadioRows,
  Section,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "@/components/business/ui";
import { TimeInput } from "@/components/business/DateTimeInputs";
import { translator } from "@/lib/i18n";
import { createLocation, saveLocation, type LocationState } from "./actions";

export interface HoursRow {
  isoWeekday: number;
  opensAt: string;
  closesAt: string;
}

export interface LocationInitial {
  name: string;
  adminAreaId: string;
  landmark: string;
  addressLine: string;
  latitude: string;
  longitude: string;
  phone: string;
  email: string;
  serviceMode: string;
  onlineBooking: boolean;
  closedOnPublicHolidays: boolean;
  hours: HoursRow[];
}

const WEEK = [1, 2, 3, 4, 5, 6, 7] as const;
const DAY_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

/** Opening hours: one row per opening (a weekday, from, to), so a split day is two rows. Times are 24-hour. */
function HoursEditor({
  language,
  rows,
  onChange,
}: {
  language: Language;
  rows: HoursRow[];
  onChange: (rows: HoursRow[]) => void;
}) {
  const t = translator(language);
  const set = (i: number, patch: Partial<HoursRow>) =>
    onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="bv-type-label mb-1">{t("settings.loc.hours")}</legend>
      <p className="bv-type-caption text-fg-muted">{t("settings.loc.hoursHint")}</p>
      {rows.length === 0 ? (
        <p className="bv-type-body text-fg-muted">{t("settings.loc.hoursNone")}</p>
      ) : null}
      <ul className="flex flex-col gap-2">
        {rows.map((r, i) => (
          <li key={i} className="flex flex-wrap items-start gap-2">
            <label className="flex basis-full flex-col gap-1 sm:basis-auto">
              <span className="bv-type-caption text-fg-muted">{t("settings.loc.day")}</span>
              <select
                value={r.isoWeekday}
                onChange={(e) => set(i, { isoWeekday: Number(e.target.value) })}
                className={`${inputClass} w-full sm:w-40`}
              >
                {WEEK.map((d) => (
                  <option key={d} value={d}>
                    {t(`settings.day.${DAY_KEYS[d - 1]!}`)}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="bv-type-caption text-fg-muted">{t("settings.loc.opens")}</span>
              <TimeInput
                language={language}
                value={r.opensAt}
                onChange={(e) => set(i, { opensAt: e.target.value })}
                className={`${inputClass} w-28 sm:w-32`}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="bv-type-caption text-fg-muted">{t("settings.loc.closes")}</span>
              <TimeInput
                language={language}
                value={r.closesAt}
                onChange={(e) => set(i, { closesAt: e.target.value })}
                className={`${inputClass} w-28 sm:w-32`}
              />
            </label>
            <div className="flex flex-col gap-1">
              <span aria-hidden className="bv-type-caption">
                &nbsp;
              </span>
              <button
                type="button"
                onClick={() => onChange(rows.filter((_, j) => j !== i))}
                className={secondaryButtonClass}
              >
                {t("settings.loc.removeRow")}
              </button>
            </div>
          </li>
        ))}
      </ul>
      <button
        type="button"
        onClick={() => onChange([...rows, { isoWeekday: 1, opensAt: "08:00", closesAt: "20:00" }])}
        className={`${secondaryButtonClass} self-start`}
      >
        {t("settings.loc.addRow")}
      </button>
    </fieldset>
  );
}

/** One place of the business: its details, where it is (landmark first, with an optional map pin) and when it is open. */
export function LocationForm({
  language,
  orgId,
  legalEntityId,
  areas,
  initial,
  edit,
}: {
  language: Language;
  orgId: string;
  legalEntityId: string;
  areas: { id: string; label: string }[];
  initial: LocationInitial;
  /** Present when an existing location is changed: its id and the version being changed. */
  edit?: { locationId: string; version: number };
}) {
  const t = translator(language);
  const [state, action, pending] = useActionState(
    edit
      ? saveLocation.bind(null, language, orgId, edit.locationId, legalEntityId, edit.version)
      : createLocation.bind(null, language, orgId, legalEntityId),
    {} as LocationState,
  );
  const [hours, setHours] = useState(initial.hours);
  const [premises, setPremises] = useState(initial.serviceMode);
  return (
    <form action={action} className="flex max-w-2xl flex-col gap-8">
      <input type="hidden" name="hours" value={JSON.stringify(hours)} />
      <Section title={t("settings.loc.details")}>
        <Field label={t("settings.loc.name")}>
          <input
            name="name"
            required
            maxLength={120}
            defaultValue={initial.name}
            className={inputClass}
          />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("settings.loc.phone")}>
            <input
              name="phone"
              type="tel"
              inputMode="tel"
              autoComplete="off"
              defaultValue={initial.phone}
              className={inputClass}
            />
          </Field>
          <Field label={t("settings.loc.email")}>
            <input name="email" type="email" defaultValue={initial.email} className={inputClass} />
          </Field>
        </div>
      </Section>
      <Section title={t("settings.loc.where")}>
        <Field label={t("settings.loc.landmark")} hint={t("settings.loc.landmarkHint")}>
          <input
            name="landmark"
            required
            maxLength={300}
            defaultValue={initial.landmark}
            className={inputClass}
          />
        </Field>
        <Field label={t("settings.loc.subCity")}>
          <select
            name="adminAreaId"
            required
            defaultValue={initial.adminAreaId || areas[0]?.id}
            className={inputClass}
          >
            {areas.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("settings.loc.addressLine")}>
          <input
            name="addressLine"
            maxLength={200}
            defaultValue={initial.addressLine}
            className={inputClass}
          />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("settings.loc.latitude")} hint={t("settings.loc.pinHint")}>
            <input
              name="latitude"
              inputMode="decimal"
              defaultValue={initial.latitude}
              className={inputClass}
            />
          </Field>
          <Field label={t("settings.loc.longitude")}>
            <input
              name="longitude"
              inputMode="decimal"
              defaultValue={initial.longitude}
              className={inputClass}
            />
          </Field>
        </div>
      </Section>
      <Section title={t("settings.loc.opening")}>
        <HoursEditor language={language} rows={hours} onChange={setHours} />
        <label className="flex min-h-12 cursor-pointer items-center justify-between gap-4">
          <span className="bv-type-body">{t("settings.loc.closedHolidays")}</span>
          <CheckBox name="closedOnPublicHolidays" defaultChecked={initial.closedOnPublicHolidays} />
        </label>
      </Section>
      <Section title={t("settings.loc.booking")}>
        <label className="flex min-h-12 cursor-pointer items-center justify-between gap-4">
          <span className="bv-type-body">{t("settings.loc.online")}</span>
          <CheckBox name="onlineBooking" defaultChecked={initial.onlineBooking} />
        </label>
        <div onChange={(e) => setPremises((e.target as HTMLInputElement).value)}>
          <RadioRows
            legend={t("settings.loc.mode")}
            name="serviceMode"
            defaultValue={premises}
            options={[
              { value: "ON_PREMISES", label: t("settings.loc.mode.ON_PREMISES") },
              { value: "MOBILE_ONLY", label: t("settings.loc.mode.MOBILE_ONLY") },
              { value: "BOTH", label: t("settings.loc.mode.BOTH") },
            ]}
          />
        </div>
      </Section>
      <FormMessage error={state.error} done={state.done} />
      <button disabled={pending} className={`${buttonClass} self-start`}>
        {edit ? t("settings.save") : t("settings.loc.create")}
      </button>
    </form>
  );
}
