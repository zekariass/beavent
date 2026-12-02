"use client";

import { useActionState, useTransition } from "react";
import type { Language } from "@beavent/i18n";
import {
  Field,
  FormMessage,
  inputClass,
  secondaryButtonLargeClass,
} from "@/components/business/ui";
import { translator } from "@/lib/i18n";
import { changeClassDate, type ClassState } from "../class-actions";
import { whenText } from "../when";
import { ClashList } from "./ClashList";

export interface ClassDateRow {
  id: string;
  startsAt: string;
  endsAt: string;
  status: string;
  instructorId?: string;
  instructorName?: string;
  roomId?: string;
  roomName?: string;
  substitute: boolean;
  spotsLeft?: number | null;
  over: boolean;
}

/** Instructors and rooms of the place that can be chosen for one date. */
export interface ClassChoices {
  staff: { id: string; name: string }[];
  rooms: { id: string; name: string; capacity?: number }[];
  capacity?: number | null;
}

function DateChange({
  language,
  orgId,
  eventId,
  zone,
  date,
  choices,
}: {
  language: Language;
  orgId: string;
  eventId: string;
  zone: string;
  date: ClassDateRow;
  choices: ClassChoices;
}) {
  const t = translator(language);
  const [state, action, pending] = useActionState(
    changeClassDate.bind(null, language, orgId, eventId, date.id),
    {} as ClassState,
  );
  // Submitted by hand so a refused save does not reset the form: what was chosen stays while the clashes are read.
  const [, startTransition] = useTransition();
  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
    startTransition(() => action(data));
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-4 pt-3">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("events.class.instructor")}>
          <select
            name="instructorStaffId"
            defaultValue={date.instructorId ?? ""}
            className={inputClass}
          >
            {choices.staff.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("events.class.room")}>
          <select name="roomResourceId" defaultValue={date.roomId ?? ""} className={inputClass}>
            {choices.rooms
              .filter((r) => !r.capacity || !choices.capacity || r.capacity >= choices.capacity)
              .map((r) => (
                <option key={r.id} value={r.id}>
                  {r.capacity ? `${r.name} · ${r.capacity}` : r.name}
                </option>
              ))}
          </select>
        </Field>
      </div>
      {state.clashes ? <ClashList language={language} clashes={state.clashes} zone={zone} /> : null}
      <FormMessage error={state.error} done={state.done} />
      <button disabled={pending} className={`self-start ${secondaryButtonLargeClass}`}>
        {t("events.class.date.apply")}
      </button>
      <p className="bv-type-caption text-fg-muted">{t("events.class.date.postpone")}</p>
    </form>
  );
}

/** Every date of the class with who teaches it, in which room and the places left; a date can get its own teacher. */
export function ClassDates({
  language,
  orgId,
  eventId,
  zone,
  dates,
  choices,
  canChange,
  total,
}: {
  language: Language;
  orgId: string;
  eventId: string;
  zone: string;
  dates: ClassDateRow[];
  choices: ClassChoices;
  canChange: boolean;
  total?: number | null;
}) {
  const t = translator(language);
  return (
    <section className="flex max-w-2xl flex-col gap-3">
      <h2 className="bv-type-title2">{t("events.class.dates")}</h2>
      {dates.length === 0 ? (
        <p className="bv-type-body text-fg-muted">{t("events.class.dates.none")}</p>
      ) : (
        <ul className="divide-y divide-border border-y border-border">
          {dates.map((d) => {
            const cancelled = d.status === "CANCELLED";
            return (
              <li key={d.id} className="flex flex-col px-3 py-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="bv-type-body font-semibold">
                    {whenText(d.startsAt, zone, language)}
                  </span>
                  <span className="bv-type-label text-fg-muted">
                    {cancelled
                      ? t("events.class.date.cancelled")
                      : d.over
                        ? t("events.class.date.over")
                        : d.spotsLeft === 0
                          ? t("events.class.spotsFull")
                          : d.spotsLeft != null && total
                            ? t("events.class.spots", { left: d.spotsLeft, total })
                            : ""}
                  </span>
                </div>
                {d.instructorName ? (
                  <span className="bv-type-label text-fg-muted">
                    {t("events.class.date.teaches", { name: d.instructorName })}
                    {d.roomName ? ` · ${t("events.class.date.room", { name: d.roomName })}` : ""}
                    {d.substitute ? ` · ${t("events.class.date.substitute")}` : ""}
                  </span>
                ) : null}
                {canChange && !cancelled && !d.over ? (
                  <details className="group">
                    <summary className="bv-type-label inline-flex min-h-11 cursor-pointer items-center text-primary hover:text-primary-pressed focus-visible:outline-2 focus-visible:outline-focus">
                      {t("events.class.date.change")}
                    </summary>
                    <DateChange
                      language={language}
                      orgId={orgId}
                      eventId={eventId}
                      zone={zone}
                      date={d}
                      choices={choices}
                    />
                  </details>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
