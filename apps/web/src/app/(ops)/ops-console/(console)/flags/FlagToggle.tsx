"use client";

import { useActionState, useEffect, useId, useRef } from "react";
import { switchClass } from "@/components/business/ui";
import { setFlag, type FlagState } from "./actions";

export interface FlagText {
  title: string;
  reason: string;
  save: string;
  cancel: string;
}

/**
 * A flag's switch. It shows what is saved; pressing it asks for the reason (kept in the audit log) and only then
 * changes the flag, so the switch never says something the server has not done.
 */
export function FlagToggle({
  code,
  label,
  enabled,
  disabled,
  text,
}: {
  code: string;
  label: string;
  enabled: boolean;
  disabled: boolean;
  text: FlagText;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [state, action, pending] = useActionState(
    setFlag.bind(null, code, !enabled),
    {} as FlagState,
  );
  useEffect(() => {
    if (state.saved) dialog.current?.close();
  }, [state]);
  return (
    <>
      <input
        type="checkbox"
        role="switch"
        aria-label={label}
        checked={enabled}
        disabled={disabled}
        onChange={() => dialog.current?.showModal()}
        className={`${switchClass} disabled:cursor-not-allowed disabled:opacity-50`}
      />
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        className="m-auto w-[min(30rem,calc(100vw-2rem))] rounded-xl bg-surface-raised p-8 text-start text-fg shadow-overlay backdrop:bg-scrim"
      >
        <form action={action} className="bv-type-body flex flex-col gap-4">
          <h2 id={titleId} className="bv-type-title1">
            {text.title}
          </h2>
          <label className="bv-type-label flex flex-col gap-2">
            {text.reason}
            <input
              name="reason"
              required
              minLength={5}
              maxLength={500}
              className="min-h-12 rounded-lg border border-border-strong bg-surface-raised px-4 text-base font-normal outline-none focus:border-primary focus:ring-1 focus:ring-primary"
            />
          </label>
          {state.error && (
            <p role="alert" className="bv-type-label text-danger">
              {state.error}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-3">
            <button
              type="button"
              onClick={() => dialog.current?.close()}
              className="inline-flex min-h-12 items-center rounded-lg border border-border-strong bg-surface-raised px-5 font-semibold hover:bg-surface"
            >
              {text.cancel}
            </button>
            <button
              disabled={pending}
              className="inline-flex min-h-12 items-center rounded-lg bg-brand-gradient px-5 font-semibold text-on-gradient hover:opacity-90 disabled:opacity-50"
            >
              {text.save}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
