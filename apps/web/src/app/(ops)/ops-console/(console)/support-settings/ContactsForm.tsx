"use client";

import { useActionState } from "react";
import { saveSupportContacts, type ContactsState } from "./actions";

export interface ContactsLabels {
  phone: string;
  phoneHint: string;
  email: string;
  hours: string;
  hoursHint: string;
  days: string;
  daysHint: string;
  escalation: string;
  messageEn: string;
  messageAm: string;
  reason: string;
  reasonHint: string;
  save: string;
  saved: string;
}

export interface ContactsValues {
  phone?: string;
  email?: string;
  hours?: string;
  days?: string;
  escalation?: string;
  messageEn?: string;
  messageAm?: string;
}

const field =
  "min-h-12 rounded-lg border border-border-strong bg-surface-raised px-4 py-2 text-base font-normal outline-none focus:border-primary focus:ring-1 focus:ring-primary";

/** A market's support contacts (A-21). The server action needs a fresh code; the reason goes to the audit log. */
export function ContactsForm({
  marketId,
  values,
  labels,
}: {
  marketId: string;
  values: ContactsValues;
  labels: ContactsLabels;
}) {
  const [state, action, pending] = useActionState(
    saveSupportContacts.bind(null, marketId),
    {} as ContactsState,
  );
  const input = (name: keyof ContactsValues, label: string, hint?: string, type = "text") => (
    <label className="bv-type-label flex flex-col gap-2">
      {label}
      <input name={name} type={type} defaultValue={values[name]} className={field} />
      {hint && <span className="bv-type-caption font-normal text-fg-muted">{hint}</span>}
    </label>
  );
  return (
    <form action={action} className="bv-type-body flex max-w-2xl flex-col gap-4">
      {input("phone", labels.phone, labels.phoneHint, "tel")}
      {input("email", labels.email, undefined, "email")}
      {input("hours", labels.hours, labels.hoursHint)}
      {input("days", labels.days, labels.daysHint)}
      {input("messageEn", labels.messageEn)}
      <label className="bv-type-label flex flex-col gap-2">
        {labels.messageAm}
        <input name="messageAm" lang="am" defaultValue={values.messageAm} className={field} />
      </label>
      {input("escalation", labels.escalation)}
      <label className="bv-type-label flex flex-col gap-2">
        {labels.reason}
        <textarea
          name="reason"
          required
          minLength={5}
          maxLength={500}
          rows={2}
          className="rounded-lg border border-border-strong bg-surface-raised px-4 py-3 text-base font-normal outline-none focus:border-primary focus:ring-1 focus:ring-primary"
        />
        <span className="bv-type-caption font-normal text-fg-muted">{labels.reasonHint}</span>
      </label>
      {state.error && (
        <p role="alert" className="bv-type-label text-danger">
          {state.error}
        </p>
      )}
      {state.saved && !pending && (
        <p role="status" className="rounded-lg bg-success-subtle p-3">
          {labels.saved}
        </p>
      )}
      <button
        disabled={pending}
        className="inline-flex min-h-12 items-center justify-center self-start rounded-lg bg-brand-gradient px-5 py-2 font-semibold text-on-gradient hover:opacity-90 disabled:opacity-50"
      >
        {labels.save}
      </button>
    </form>
  );
}
