"use client";

import { useActionState, useRef, useState } from "react";
import { useAdminT } from "./AdminLanguage";

export interface DecisionState {
  error?: string;
  done?: string;
}

const base =
  "inline-flex min-h-12 items-center justify-center rounded-lg px-5 py-2 font-semibold disabled:opacity-50";
const primaryClass = `${base} bg-brand-gradient text-on-gradient hover:opacity-90`;
const quietClass = `${base} border border-border-strong bg-surface-raised text-fg hover:bg-surface`;

/**
 * One button per possible decision (the first is the main one). Pressing one opens a dialog that asks for the reason
 * (5 to 500 characters, kept in the audit log) and sends `decision` and `reason` to the server action.
 */
export function DecisionButtons({
  choices,
  action,
  title,
  reasonLabel,
  reasonHint,
  labels,
  quiet = false,
}: {
  choices: [value: string, label: string][];
  action: (state: DecisionState, form: FormData) => Promise<DecisionState>;
  title: string;
  reasonLabel: string;
  reasonHint?: string;
  /** The dialog's two buttons; the console's own wording when not given. */
  labels?: { cancel: string; save: string };
  /** In a list with a decision per row no button takes the gradient: the screen keeps its one main action. */
  quiet?: boolean;
}) {
  const { t } = useAdminT();
  const dialog = useRef<HTMLDialogElement>(null);
  const [choice, setChoice] = useState(choices[0]?.[0] ?? "");
  const [state, formAction, pending] = useActionState(action, {} as DecisionState);
  const label = choices.find(([v]) => v === choice)?.[1] ?? "";
  if (state.done) {
    return (
      <p role="status" className="bv-type-label text-success">
        {state.done}
      </p>
    );
  }
  return (
    <>
      <div className="flex flex-wrap gap-3">
        {choices.map(([value, text], i) => (
          <button
            key={value}
            type="button"
            className={`${i === 0 && !quiet ? primaryClass : quietClass} min-h-10 px-4`}
            onClick={() => {
              setChoice(value);
              dialog.current?.showModal();
            }}
          >
            {text}
          </button>
        ))}
      </div>
      <dialog
        ref={dialog}
        aria-label={title}
        className="m-auto w-[min(30rem,calc(100vw-2rem))] rounded-xl bg-surface-raised p-8 text-fg backdrop:bg-scrim"
      >
        <form action={formAction} className="bv-type-body flex flex-col gap-4">
          <h2 className="bv-type-title1">
            {title}: {label}
          </h2>
          <input type="hidden" name="decision" value={choice} />
          <label className="bv-type-label flex flex-col gap-2">
            {reasonLabel}
            <textarea
              name="reason"
              required
              minLength={5}
              maxLength={500}
              rows={3}
              className="rounded-lg border border-border-strong bg-surface-raised px-4 py-3 text-base font-normal outline-none focus:border-primary focus:ring-1 focus:ring-primary"
            />
            <span className="bv-type-caption font-normal text-fg-muted">
              {reasonHint ?? t("admin.decision.hint")}
            </span>
          </label>
          {state.error && (
            <p role="alert" className="bv-type-label text-danger">
              {state.error}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-3 pt-2">
            <button type="button" className={quietClass} onClick={() => dialog.current?.close()}>
              {labels?.cancel ?? t("admin.cancel")}
            </button>
            <button disabled={pending} className={primaryClass}>
              {labels?.save ?? t("admin.decision.save")}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
