"use client";

import { DateInput, TimeInput } from "@/components/business/DateTimeInputs";
import { useActionState, useRef, useState, useTransition, type FormEvent } from "react";
import type { Language } from "@beavent/i18n";
import {
  Field,
  FormMessage,
  buttonClass,
  dangerButtonClass,
  inputClass,
  secondaryButtonClass,
  secondaryButtonLargeClass,
} from "@/components/business/ui";
import { StepUpFields } from "@/components/business/StepUpFields";
import { useResendWait, waitClock } from "@/components/use-resend-wait";
import { translator } from "@/lib/i18n";
import {
  cancelEvent,
  exportAttendees,
  pauseSales,
  postponeDate,
  resumeSales,
  voidTicket,
  type ExportState,
  type OpsState,
} from "./ops-actions";

const idle: OpsState = {};

/**
 * Submits a form to an action by hand, so what was typed stays when the answer is "a fresh code first" (a form action
 * clears its fields after every answer). The code the person types joins the form's own fields.
 */
function useGuarded(run: (form: FormData) => Promise<OpsState>) {
  const [state, setState] = useState<OpsState>(idle);
  const [pending, start] = useTransition();
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    start(async () => setState(await run(form)));
  };
  const dismiss = () => setState(idle);
  return { state, pending, submit, dismiss };
}

export interface DateChoice {
  id: string;
  label: string;
}

/**
 * Pausing and resuming sales: reversible, so no confirmation. One form for both, so the message of the last change
 * stays on the page when the button turns into its opposite.
 */
export function SalesSwitch({
  language,
  orgId,
  eventId,
  paused,
}: {
  language: Language;
  orgId: string;
  eventId: string;
  paused: boolean;
}) {
  const t = translator(language);
  const [state, action, pending] = useActionState<OpsState, FormData>(
    (previous, form) =>
      paused
        ? resumeSales(language, orgId, eventId)
        : pauseSales(language, orgId, eventId, previous, form),
    idle,
  );
  return (
    <form action={action} className="flex max-w-2xl flex-col gap-4">
      {paused ? null : (
        <>
          <p className="bv-type-body text-fg-muted">{t("events.ops.pause.body")}</p>
          <Field label={t("events.ops.pause.reason")}>
            <input name="reason" maxLength={500} className={inputClass} />
          </Field>
        </>
      )}
      <FormMessage error={state.error} done={state.done} />
      <button
        disabled={pending}
        className={`self-start ${paused ? buttonClass : secondaryButtonLargeClass}`}
      >
        {t(paused ? "events.ops.resume.action" : "events.ops.pause.action")}
      </button>
    </form>
  );
}

/** Moving a date: typed in the event's own time zone, and confirmed because everyone holding a ticket is told. */
export function PostponeForm({
  language,
  orgId,
  eventId,
  timezone,
  dates,
}: {
  language: Language;
  orgId: string;
  eventId: string;
  timezone: string;
  /** The dates still to come, when there is more than one. */
  dates: DateChoice[];
}) {
  const t = translator(language);
  const { state, pending, submit, dismiss } = useGuarded((form) =>
    postponeDate(language, orgId, eventId, idle, form),
  );
  return (
    <form
      onSubmit={(e) => {
        // Asked once; with the code on screen the person has already said yes.
        if (!state.stepUp && !window.confirm(t("events.ops.postpone.confirm"))) {
          e.preventDefault();
          return;
        }
        submit(e);
      }}
      className="flex max-w-2xl flex-col gap-5"
    >
      <input type="hidden" name="timezone" value={timezone} />
      <p className="bv-type-body text-fg-muted">{t("events.ops.postpone.body")}</p>
      {dates.length > 1 ? (
        <Field label={t("events.ops.postpone.date")}>
          <select name="occurrenceId" required className={inputClass}>
            {dates.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>
        </Field>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("events.ops.postpone.startDate")}>
          <DateInput language={language} name="startDate" required className={inputClass} />
        </Field>
        <Field label={t("events.ops.postpone.startTime")}>
          <TimeInput language={language} name="startTime" required className={inputClass} />
        </Field>
        <Field label={t("events.ops.postpone.endDate")}>
          <DateInput language={language} name="endDate" className={inputClass} />
        </Field>
        <Field label={t("events.ops.postpone.endTime")}>
          <TimeInput language={language} name="endTime" required className={inputClass} />
        </Field>
        <Field label={t("events.ops.postpone.doors")}>
          <TimeInput language={language} name="doorsTime" className={inputClass} />
        </Field>
        <Field label={t("events.ops.postpone.window")}>
          <input
            type="number"
            name="refundWindowDays"
            min={0}
            max={60}
            defaultValue={14}
            inputMode="numeric"
            className={inputClass}
          />
        </Field>
      </div>
      <Field label={t("events.ops.postpone.reason")}>
        <input name="reason" maxLength={500} className={inputClass} />
      </Field>
      {state.stepUp ? (
        <StepUpFields language={language} why={t("events.ops.stepUp.why")} onCancel={dismiss} />
      ) : null}
      <FormMessage error={state.error} done={state.done} />
      <button disabled={pending} className={`self-start ${secondaryButtonLargeClass}`}>
        {t("events.ops.postpone.action")}
      </button>
    </form>
  );
}

/**
 * Cancelling: two steps, because it cannot be undone. The first says what it will do in numbers; the second is the
 * only danger button on the page.
 */
export function CancelForm({
  language,
  orgId,
  eventId,
  dates,
  tickets,
  refundText,
}: {
  language: Language;
  orgId: string;
  eventId: string;
  dates: DateChoice[];
  /** How many tickets are good now, and what would be given back, in words. */
  tickets: number;
  refundText: string;
}) {
  const t = translator(language);
  const [asking, setAsking] = useState(false);
  const { state, pending, submit, dismiss } = useGuarded((form) =>
    cancelEvent(language, orgId, eventId, idle, form),
  );
  return (
    <form onSubmit={submit} className="flex max-w-2xl flex-col gap-4">
      <p className="bv-type-body text-fg-muted">{t("events.ops.cancel.body")}</p>
      {dates.length > 1 ? (
        <Field label={t("events.ops.cancel.scope")}>
          <select name="occurrenceId" className={inputClass} disabled={asking}>
            <option value="">{t("events.ops.cancel.all")}</option>
            {dates.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>
        </Field>
      ) : null}
      <Field label={t("events.ops.cancel.reason")}>
        <input name="reason" maxLength={500} readOnly={asking} className={inputClass} />
      </Field>
      {asking ? (
        <div
          role="alertdialog"
          aria-label={t("events.ops.cancel.title")}
          className="flex flex-col gap-3"
        >
          <p className="bv-type-label-strong">
            {t("events.ops.cancel.summary", { tickets, amount: refundText })}
          </p>
          {state.stepUp ? (
            <StepUpFields
              language={language}
              why={t("events.ops.stepUp.why")}
              onCancel={() => {
                dismiss();
                setAsking(false);
              }}
            />
          ) : null}
          <div className="flex flex-wrap gap-3">
            <button disabled={pending} className={dangerButtonClass}>
              {t("events.ops.cancel.confirm")}
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() => setAsking(false)}
              className={secondaryButtonLargeClass}
            >
              {t("events.ops.cancel.keep")}
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setAsking(true)}
          className={`self-start ${secondaryButtonLargeClass}`}
        >
          {t("events.ops.cancel.action")}
        </button>
      )}
      <FormMessage error={state.error} done={state.done} />
    </form>
  );
}

/** One ticket taken back, with the reason the record keeps. */
export function VoidTicketForm({
  language,
  orgId,
  eventId,
  ticketId,
}: {
  language: Language;
  orgId: string;
  eventId: string;
  ticketId: string;
}) {
  const t = translator(language);
  const { state, pending, submit, dismiss } = useGuarded((form) =>
    voidTicket(language, orgId, eventId, ticketId, idle, form),
  );
  return (
    <details className="group">
      <summary className="bv-type-label inline-flex min-h-11 cursor-pointer list-none items-center text-primary hover:underline">
        {t("events.ops.void.open")}
      </summary>
      <form onSubmit={submit} className="mt-3 flex max-w-md flex-col gap-3">
        <p className="bv-type-caption text-fg-muted">{t("events.ops.void.help")}</p>
        <Field label={t("events.ops.void.reason")}>
          <input name="reason" required maxLength={500} className={inputClass} />
        </Field>
        {state.stepUp ? (
          <StepUpFields language={language} why={t("events.ops.stepUp.why")} onCancel={dismiss} />
        ) : null}
        <FormMessage error={state.error} done={state.done} />
        <button disabled={pending} className={`self-start ${secondaryButtonLargeClass}`}>
          {t("events.ops.void.confirm")}
        </button>
      </form>
    </details>
  );
}

/** The spreadsheet: a fresh code first (it holds people's details), then the file is saved from the answer. */
export function ExportForm({
  language,
  orgId,
  eventId,
  filters,
}: {
  language: Language;
  orgId: string;
  eventId: string;
  /** The list's current filters as a query string. */
  filters: string;
}) {
  const t = translator(language);
  const form = useRef<HTMLFormElement>(null);
  // A code went to this number a moment ago: the answer says to wait. The wait counts down here and the code is asked
  // for again by itself when it ends.
  const { begin, clear, waiting, seconds } = useResendWait(() => form.current?.requestSubmit());
  const [state, action, pending] = useActionState<ExportState, FormData>(async (previous, data) => {
    const next = await exportAttendees(language, orgId, eventId, filters, previous, data);
    if (next.challengeId) clear();
    if (next.wait && begin(next.wait)) return {};
    if (next.csv) {
      const url = URL.createObjectURL(new Blob([next.csv], { type: "text/csv;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = next.filename ?? "attendees.csv";
      link.click();
      URL.revokeObjectURL(url);
      return {};
    }
    return next;
  }, {});
  return (
    <details>
      <summary className={`${secondaryButtonClass} cursor-pointer list-none`}>
        {t("events.ops.export.title")}
      </summary>
      <form ref={form} action={action} className="mt-3 flex max-w-md flex-col gap-3">
        <p className="bv-type-caption text-fg-muted">{t("events.ops.export.help")}</p>
        {state.challengeId ? (
          <>
            <p role="status" className="bv-type-label">
              {t("events.ops.export.sent", { to: state.sentTo ?? "" })}
            </p>
            <Field label={t("events.ops.export.code")}>
              <input
                name="code"
                required
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{4,8}"
                className={inputClass}
              />
            </Field>
          </>
        ) : null}
        {waiting ? (
          <p role="status" className="bv-type-label bv-numeric text-fg-muted">
            {t("mobile.stepUp.wait", { time: waitClock(seconds) })}
          </p>
        ) : null}
        <FormMessage error={state.error} />
        <button disabled={pending || waiting} className={`self-start ${secondaryButtonLargeClass}`}>
          {state.challengeId ? t("events.ops.export.download") : t("events.ops.export.send")}
        </button>
      </form>
    </details>
  );
}
