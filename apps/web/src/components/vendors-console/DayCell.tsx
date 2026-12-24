"use client";

import type { Language } from "@beavent/i18n";
import type { GridCell } from "@beavent/venue/vendors-console";
import { GuardedDialog, type GuardedState } from "@/components/business/GuardedDialog";
import { Field, inputClass } from "@/components/business/ui";
import { translator } from "@/lib/i18n";
import { dayClass } from "./day-style";

function DayFace({ cell, hint }: { cell: GridCell; hint: string | null }) {
  return (
    <>
      <span
        className={`bv-type-label tabular-nums ${cell.kind === "closed" ? "line-through" : ""}`}
      >
        {cell.day}
      </span>
      {hint ? <span className="bv-type-caption leading-none tabular-nums">{hint}</span> : null}
    </>
  );
}

/**
 * One day of the month. A person who may manage the business (and a day not yet past) opens a dialog to close the day
 * (with a note only they see) or open it again; the rest see the day as it is. The same words are in the list under the
 * grid, so the grid is never the only way to read it.
 */
export function DayCell({
  language,
  cell,
  title,
  secondTitle,
  sheet,
  standNote,
  canManage,
  label,
  close,
  open,
}: {
  language: Language;
  cell: GridCell;
  title: string;
  secondTitle: string;
  /** What the day is, in a sentence. */
  sheet: string;
  /** Said when closing a day that already has bookings. */
  standNote: string | null;
  canManage: boolean;
  /** The day for screen readers: its date and what it is. */
  label: string;
  close: (form: FormData) => Promise<GuardedState>;
  open: (form: FormData) => Promise<GuardedState>;
}) {
  const t = translator(language);
  const hint = cell.kind === "booked" || cell.kind === "full" ? String(cell.booked) : null;
  if (!canManage || cell.past) {
    return (
      <div role="img" aria-label={label} className={dayClass(cell)}>
        <DayFace cell={cell} hint={hint} />
      </div>
    );
  }
  const closed = cell.kind === "closed";
  return (
    <GuardedDialog
      language={language}
      trigger={<DayFace cell={cell} hint={hint} />}
      triggerClassName={`${dayClass(cell)} hover:border-border-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus`}
      ariaLabel={label}
      title={title}
      description={
        <>
          <p className="bv-type-caption">{secondTitle}</p>
          <p className="bv-type-body mt-2 text-fg">{sheet}</p>
          {closed && cell.note ? (
            <p className="bv-type-caption mt-1">{`\u201C${cell.note}\u201D`}</p>
          ) : null}
          {standNote ? <p className="bv-type-caption mt-1">{standNote}</p> : null}
        </>
      }
      submitLabel={t(
        closed ? "vendorConsole.availability.open" : "vendorConsole.availability.close",
      )}
      run={closed ? open : close}
    >
      {closed ? null : (
        <Field
          label={t("vendorConsole.availability.note")}
          hint={t("vendorConsole.availability.noteHelper")}
        >
          <input
            name="note"
            maxLength={200}
            defaultValue={cell.note ?? ""}
            className={inputClass}
          />
        </Field>
      )}
    </GuardedDialog>
  );
}
