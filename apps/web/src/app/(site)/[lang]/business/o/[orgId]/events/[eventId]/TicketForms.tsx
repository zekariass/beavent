"use client";

import { DateInput, TimeInput } from "@/components/business/DateTimeInputs";
import { useActionState, useState } from "react";
import type { Language } from "@beavent/i18n";
import {
  buttonClass,
  chipClass,
  Field,
  FormMessage,
  inputClass,
  secondaryButtonClass,
  switchClass,
  secondaryButtonLargeClass,
} from "@/components/business/ui";
import { translator } from "@/lib/i18n";
import { createHold, saveCapacity, saveTicketType, type EventState } from "../actions";
import { Repeater } from "./Repeater";

const idle: EventState = {};

type Pricing = "PAID" | "FREE" | "DONATION" | "PAY_WHAT_YOU_WANT";

export interface TicketTypeInitial {
  nameEn: string;
  nameAm: string;
  descriptionEn: string;
  descriptionAm: string;
  pricing: Pricing;
  price: string;
  minPrice: string;
  quantity: string;
  minPerOrder: string;
  maxPerOrder: string;
  salesStartDate: string;
  salesStartTime: string;
  salesEndDate: string;
  salesEndTime: string;
  releaseAfter: string;
  visibility: string;
  status: string;
  transferable: boolean;
  requiresAttendeeDetails: boolean;
  feeHandling: string;
  admissionsPerUnit: string;
  phases: Record<string, string>[];
  /** A series pass: one purchase for every date of the class still to come. */
  pass: boolean;
}

/** One ticket type: its price, how many there are, when it is on sale and who sees it. */
export function TicketTypeForm({
  language,
  orgId,
  eventId,
  typeId,
  currency,
  initial,
  others,
  classSeries = false,
}: {
  language: Language;
  orgId: string;
  eventId: string;
  typeId: string | null;
  currency: string;
  initial: TicketTypeInitial;
  /** The event's other ticket types, for "goes on sale when this one sells out". */
  others: { id: string; label: string }[];
  /** A class: a ticket type can be a pass for every date. */
  classSeries?: boolean;
}) {
  const t = translator(language);
  const [state, action, pending] = useActionState(
    saveTicketType.bind(null, language, orgId, eventId, typeId, currency),
    idle,
  );
  const [pricing, setPricing] = useState<Pricing>(initial.pricing);
  const choice = (name: string, value: string, options: string[], label: (o: string) => string) => (
    <select name={name} defaultValue={value} className={inputClass}>
      {options.map((o) => (
        <option key={o} value={o}>
          {label(o)}
        </option>
      ))}
    </select>
  );
  const check = (name: string, label: string, checked: boolean) => (
    <label className="flex min-h-14 items-center justify-between gap-4 border-b border-border py-2">
      <span className="bv-type-body">{label}</span>
      <input
        type="checkbox"
        role="switch"
        name={name}
        defaultChecked={checked}
        className={switchClass}
      />
    </label>
  );
  return (
    <form action={action} className="flex max-w-2xl flex-col gap-5">
      <Field label={t("portal.events.tickets.nameEn")}>
        <input
          name="name.en"
          maxLength={120}
          defaultValue={initial.nameEn}
          className={inputClass}
        />
      </Field>
      <Field label={t("portal.events.tickets.nameAm")}>
        <input
          name="name.am"
          lang="am"
          maxLength={120}
          defaultValue={initial.nameAm}
          className={inputClass}
        />
      </Field>
      <Field label={t("portal.events.tickets.descEn")}>
        <textarea
          name="description.en"
          rows={2}
          maxLength={500}
          defaultValue={initial.descriptionEn}
          className={inputClass}
        />
      </Field>
      <Field label={t("portal.events.tickets.descAm")}>
        <textarea
          name="description.am"
          lang="am"
          rows={2}
          maxLength={500}
          defaultValue={initial.descriptionAm}
          className={inputClass}
        />
      </Field>
      <fieldset className="flex flex-wrap gap-2">
        <legend className="sr-only">{t("portal.events.tickets.pricing")}</legend>
        {(["PAID", "FREE", "DONATION", "PAY_WHAT_YOU_WANT"] as const).map((p) => (
          <label key={p} className={chipClass}>
            <input
              type="radio"
              name="pricing"
              value={p}
              checked={pricing === p}
              onChange={() => setPricing(p)}
              className="sr-only"
            />
            {t(`portal.events.tickets.pricing.${p}`)}
          </label>
        ))}
      </fieldset>
      {pricing !== "FREE" ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={t(
              pricing === "PAID"
                ? "portal.events.tickets.price"
                : "portal.events.tickets.suggested",
            )}
          >
            <input
              name="price"
              inputMode="decimal"
              required
              defaultValue={initial.price}
              className={inputClass}
            />
          </Field>
          {pricing !== "PAID" ? (
            <Field label={t("portal.events.tickets.minPrice")}>
              <input
                name="minPrice"
                inputMode="decimal"
                required
                defaultValue={initial.minPrice}
                className={inputClass}
              />
            </Field>
          ) : null}
        </div>
      ) : null}
      <Field label={t("portal.events.tickets.quantity")}>
        <input
          name="quantity"
          type="number"
          min={1}
          defaultValue={initial.quantity}
          className={inputClass}
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("portal.events.tickets.minPerOrder")}>
          <input
            name="minPerOrder"
            type="number"
            min={1}
            defaultValue={initial.minPerOrder}
            className={inputClass}
          />
        </Field>
        <Field label={t("portal.events.tickets.maxPerOrder")}>
          <input
            name="maxPerOrder"
            type="number"
            min={1}
            max={500}
            defaultValue={initial.maxPerOrder}
            className={inputClass}
          />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("portal.events.tickets.salesStart")}>
          <DateInput
            language={language}
            name="salesStartDate"
            defaultValue={initial.salesStartDate}
            className={inputClass}
          />
        </Field>
        <Field label={t("portal.events.tickets.salesStartTime")}>
          <TimeInput
            language={language}
            name="salesStartTime"
            defaultValue={initial.salesStartTime}
            className={inputClass}
          />
        </Field>
        <Field label={t("portal.events.tickets.salesEnd")}>
          <DateInput
            language={language}
            name="salesEndDate"
            defaultValue={initial.salesEndDate}
            className={inputClass}
          />
        </Field>
        <Field label={t("portal.events.tickets.salesEndTime")}>
          <TimeInput
            language={language}
            name="salesEndTime"
            defaultValue={initial.salesEndTime}
            className={inputClass}
          />
        </Field>
      </div>
      {others.length > 0 ? (
        <Field label={t("portal.events.tickets.releaseAfter")}>
          <select name="releaseAfter" defaultValue={initial.releaseAfter} className={inputClass}>
            <option value="">{t("portal.events.tickets.releaseNone")}</option>
            {others.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
        </Field>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("portal.events.tickets.visibility")}>
          {choice(
            "visibility",
            initial.visibility,
            ["VISIBLE", "HIDDEN", "HIDDEN_WHEN_UNAVAILABLE"],
            (o) => t(`portal.events.tickets.visibility.${o as "VISIBLE"}`),
          )}
        </Field>
        <Field label={t("portal.events.tickets.state")}>
          {choice("status", initial.status, ["ACTIVE", "PAUSED", "ARCHIVED"], (o) =>
            t(`portal.events.tickets.status.${o as "ACTIVE"}`),
          )}
        </Field>
        <Field label={t("portal.events.tickets.fees")}>
          {choice("feeHandling", initial.feeHandling, ["PASS_TO_BUYER", "ABSORB"], (o) =>
            t(`portal.events.tickets.fees.${o as "ABSORB"}`),
          )}
        </Field>
        <Field label={t("portal.events.tickets.admissions")}>
          <input
            name="admissionsPerUnit"
            type="number"
            min={1}
            max={100}
            defaultValue={initial.admissionsPerUnit}
            className={inputClass}
          />
        </Field>
      </div>
      {classSeries ? (
        <div className="flex flex-col gap-1">
          {check("pass", t("portal.events.tickets.pass"), initial.pass)}
          <p className="bv-type-caption text-fg-muted">{t("portal.events.tickets.passHint")}</p>
        </div>
      ) : null}
      {check("transferable", t("portal.events.tickets.transferable"), initial.transferable)}
      {check(
        "requiresAttendeeDetails",
        t("portal.events.tickets.attendee"),
        initial.requiresAttendeeDetails,
      )}
      {pricing === "PAID" ? (
        <div className="flex flex-col gap-3">
          <p className="bv-type-caption text-fg-muted">{t("portal.events.tickets.phaseHint")}</p>
          <Repeater
            group="phase"
            title={t("portal.events.tickets.phases")}
            initial={initial.phases}
            addLabel={t("portal.events.content.add")}
            removeLabel={t("portal.events.content.remove")}
            fields={[
              { key: "name.en", label: t("portal.events.tickets.phaseNameEn"), lang: "en" },
              { key: "name.am", label: t("portal.events.tickets.phaseNameAm"), lang: "am" },
              { key: "price", label: t("portal.events.tickets.phasePrice") },
              {
                key: "quantityLimit",
                label: t("portal.events.tickets.phaseQuantity"),
                inputType: "number",
              },
              {
                key: "fromDate",
                label: t("portal.events.tickets.phaseFromDate"),
                inputType: "date",
              },
              {
                key: "fromTime",
                label: t("portal.events.tickets.phaseFromTime"),
                inputType: "time",
              },
              { key: "toDate", label: t("portal.events.tickets.phaseToDate"), inputType: "date" },
              { key: "toTime", label: t("portal.events.tickets.phaseToTime"), inputType: "time" },
            ]}
          />
        </div>
      ) : null}
      <FormMessage error={state.error} done={state.done} />
      <button disabled={pending} className={`self-start ${buttonClass}`}>
        {t("portal.events.tickets.save")}
      </button>
    </form>
  );
}

interface PoolRow {
  key: number;
  name: string;
  quantity: string;
  ticketTypeIds: string[];
}

/** The most one date holds, and pools several ticket types share. */
export function CapacityForm({
  language,
  orgId,
  eventId,
  total,
  pools,
  types,
}: {
  language: Language;
  orgId: string;
  eventId: string;
  total: string;
  pools: { name: string; quantity: number; ticketTypeIds: string[] }[];
  types: { id: string; label: string }[];
}) {
  const t = translator(language);
  const [state, action, pending] = useActionState(
    saveCapacity.bind(null, language, orgId, eventId),
    idle,
  );
  const [limit, setLimit] = useState(total);
  const [rows, setRows] = useState<PoolRow[]>(
    pools.map((p, key) => ({
      key,
      name: p.name,
      quantity: String(p.quantity),
      ticketTypeIds: p.ticketTypeIds,
    })),
  );
  const [next, setNext] = useState(pools.length);
  const change = (key: number, patch: Partial<PoolRow>) =>
    setRows((all) => all.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  return (
    <form action={action} className="flex max-w-2xl flex-col gap-5">
      <input type="hidden" name="payload" value={JSON.stringify({ total: limit, pools: rows })} />
      <p className="bv-type-caption text-fg-muted">{t("portal.events.tickets.capacityHint")}</p>
      <Field label={t("portal.events.tickets.capacityTotal")}>
        <input
          type="number"
          min={1}
          value={limit}
          onChange={(e) => setLimit(e.target.value)}
          className={inputClass}
        />
      </Field>
      <fieldset className="flex flex-col gap-3">
        <legend className="bv-type-label mb-1">{t("portal.events.tickets.pools")}</legend>
        <p className="bv-type-caption text-fg-muted">{t("portal.events.tickets.poolsHint")}</p>
        {rows.map((row) => (
          <div key={row.key} className="flex flex-col gap-3 border-t border-border pt-3">
            <Field label={t("portal.events.tickets.poolName")}>
              <input
                value={row.name}
                maxLength={60}
                onChange={(e) => change(row.key, { name: e.target.value })}
                className={inputClass}
              />
            </Field>
            <Field label={t("portal.events.tickets.poolQuantity")}>
              <input
                type="number"
                min={1}
                value={row.quantity}
                onChange={(e) => change(row.key, { quantity: e.target.value })}
                className={inputClass}
              />
            </Field>
            <fieldset className="flex flex-col">
              <legend className="bv-type-label mb-1">{t("portal.events.tickets.poolTypes")}</legend>
              {types.map((type) => (
                <label key={type.id} className="flex min-h-11 items-center gap-3">
                  <input
                    type="checkbox"
                    checked={row.ticketTypeIds.includes(type.id)}
                    onChange={(e) =>
                      change(row.key, {
                        ticketTypeIds: e.target.checked
                          ? [...row.ticketTypeIds, type.id]
                          : row.ticketTypeIds.filter((id) => id !== type.id),
                      })
                    }
                    className="size-5 accent-primary"
                  />
                  <span className="bv-type-body">{type.label}</span>
                </label>
              ))}
            </fieldset>
            <button
              type="button"
              onClick={() => setRows((all) => all.filter((r) => r.key !== row.key))}
              className={`self-start ${secondaryButtonClass}`}
            >
              {t("portal.events.tickets.removePool")}
            </button>
          </div>
        ))}
        <button
          type="button"
          onClick={() => {
            setRows((all) => [...all, { key: next, name: "", quantity: "", ticketTypeIds: [] }]);
            setNext(next + 1);
          }}
          className={`self-start ${secondaryButtonClass}`}
        >
          {t("portal.events.tickets.addPool")}
        </button>
      </fieldset>
      <FormMessage error={state.error} done={state.done} />
      <button disabled={pending} className={`self-start ${secondaryButtonLargeClass}`}>
        {t("portal.events.tickets.saveCapacity")}
      </button>
    </form>
  );
}

/** Keeps tickets back from sale for sponsors, guests or press. */
export function HoldForm({
  language,
  orgId,
  eventId,
  types,
  dates,
}: {
  language: Language;
  orgId: string;
  eventId: string;
  types: { id: string; label: string }[];
  /** The event's dates when it has more than one. */
  dates: { id: string; label: string }[];
}) {
  const t = translator(language);
  const [state, action, pending] = useActionState(
    createHold.bind(null, language, orgId, eventId),
    idle,
  );
  return (
    <form action={action} className="flex max-w-2xl flex-col gap-4">
      <Field label={t("portal.events.tickets.holdName")}>
        <input name="name" required maxLength={80} className={inputClass} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("portal.events.tickets.holdQuantity")}>
          <input name="quantity" type="number" required min={1} className={inputClass} />
        </Field>
        <Field label={t("portal.events.tickets.holdType")}>
          <select name="ticketTypeId" className={inputClass}>
            <option value="">{t("portal.events.tickets.holdTotal")}</option>
            {types.map((type) => (
              <option key={type.id} value={type.id}>
                {type.label}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {dates.length > 1 ? (
        <Field label={t("portal.events.tickets.holdDate")}>
          <select name="occurrenceId" required className={inputClass}>
            {dates.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>
        </Field>
      ) : null}
      <FormMessage error={state.error} done={state.done} />
      <button disabled={pending} className={`self-start ${secondaryButtonLargeClass}`}>
        {t("portal.events.tickets.holdAdd")}
      </button>
    </form>
  );
}
