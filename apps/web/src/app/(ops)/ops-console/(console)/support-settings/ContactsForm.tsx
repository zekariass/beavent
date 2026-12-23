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

const field = "min-h-12 rounded-lg border border-border-strong bg-background px-3 py-2";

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
    <label className="flex flex-col gap-1">
      {label}
      <input name={name} type={type} defaultValue={values[name]} className={field} />
      {hint && <span className="text-xs text-fg-muted">{hint}</span>}
    </label>
  );
  return (
    <form action={action} className="flex max-w-2xl flex-col gap-4 text-sm">
      {input("phone", labels.phone, labels.phoneHint, "tel")}
      {input("email", labels.email, undefined, "email")}
      {input("hours", labels.hours, labels.hoursHint)}
      {input("days", labels.days, labels.daysHint)}
      {input("messageEn", labels.messageEn)}
      <label className="flex flex-col gap-1">
        {labels.messageAm}
        <input name="messageAm" lang="am" defaultValue={values.messageAm} className={field} />
      </label>
      {input("escalation", labels.escalation)}
      <label className="flex flex-col gap-1">
        {labels.reason}
        <textarea
          name="reason"
          required
          minLength={5}
          maxLength={500}
          rows={2}
          className="rounded-lg border border-border-strong bg-background px-3 py-2"
        />
        <span className="text-xs text-fg-muted">{labels.reasonHint}</span>
      </label>
      {state.error && (
        <p role="alert" className="text-danger">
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
        className="inline-flex min-h-12 items-center justify-center self-start rounded-lg bg-primary px-4 py-2 font-medium text-on-primary hover:bg-primary-pressed disabled:opacity-50"
      >
        {labels.save}
      </button>
    </form>
  );
}
