"use client";

import { useActionState } from "react";
import {
  ChipGroup,
  Field,
  FormMessage,
  Section,
  buttonClass,
  inputClass,
  switchClass,
} from "@/components/business/ui";
import { savePolicy, type FormState } from "./actions";

export interface PolicyValues {
  minNoticeMinutes: number;
  maxAdvanceDays: number;
  slotIntervalMinutes: number;
  requiresApproval: boolean;
  allowPayAtVenue: boolean;
  depositMode: string;
  depositPercent: number;
  depositFixedBirr: number;
  cancellationHours: number;
  lateCancelFeePercent: number;
  noShowFeePercent: number;
}

export function PolicyForm({
  language,
  orgId,
  values,
  labels,
}: {
  language: string;
  orgId: string;
  values: PolicyValues;
  labels: Record<string, string>;
}) {
  const [state, action, pending] = useActionState(
    savePolicy.bind(null, language, orgId),
    {} as FormState,
  );
  const num = (
    name: string,
    label: string,
    defaultValue: number | string,
    min: number,
    max?: number,
    step?: string,
  ) => (
    <Field label={label}>
      <input
        type="number"
        name={name}
        min={min}
        max={max}
        step={step}
        defaultValue={defaultValue}
        className={inputClass}
      />
    </Field>
  );
  const toggle = (name: string, label: string, checked: boolean) => (
    <label className="bv-type-body flex min-h-14 items-center justify-between gap-4 py-2">
      {label}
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
    <form action={action} className="flex max-w-160 flex-col gap-8">
      <Section title={labels.sectionBook!}>
        {num("minNoticeMinutes", labels.notice!, values.minNoticeMinutes, 0, 43200)}
        {num("maxAdvanceDays", labels.horizon!, values.maxAdvanceDays, 1, 730)}
        <Field label={labels.slot!}>
          <select
            name="slotIntervalMinutes"
            defaultValue={values.slotIntervalMinutes}
            className={inputClass}
          >
            {[5, 10, 15, 20, 30, 60].map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </Field>
        <div className="divide-y divide-border border-b border-border">
          {toggle("requiresApproval", labels.approval!, values.requiresApproval)}
          {toggle("allowPayAtVenue", labels.payAtVenue!, values.allowPayAtVenue)}
        </div>
      </Section>
      <Section title={labels.sectionDeposit!}>
        <ChipGroup
          legend={labels.deposit!}
          name="depositMode"
          defaultValue={values.depositMode}
          options={[
            { value: "NONE", label: labels.depositNone! },
            { value: "PERCENT", label: labels.depositPercent! },
            { value: "FIXED", label: labels.depositFixed! },
            { value: "FULL", label: labels.depositFull! },
          ]}
        />
        {num("depositPercent", labels.depositPercent!, values.depositPercent || "", 1, 100)}
        {num(
          "depositFixed",
          labels.depositFixed!,
          values.depositFixedBirr || "",
          1,
          undefined,
          "0.01",
        )}
      </Section>
      <Section title={labels.sectionCancel!}>
        {num("cancellationHours", labels.cancellation!, values.cancellationHours, 0, 720)}
        {num("lateCancelFeePercent", labels.lateFee!, values.lateCancelFeePercent, 0, 100)}
        {num("noShowFeePercent", labels.noShowFee!, values.noShowFeePercent, 0, 100)}
      </Section>
      <FormMessage error={state.error} done={state.done} />
      <button disabled={pending} className={`${buttonClass} self-start`}>
        {labels.save}
      </button>
    </form>
  );
}
