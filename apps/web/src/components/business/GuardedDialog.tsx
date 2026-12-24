"use client";

import { useRouter } from "next/navigation";
import { useId, useRef, useState, useTransition, type FormEvent, type ReactNode } from "react";
import type { Language } from "@beavent/i18n";
import { translator } from "@/lib/i18n";
import { buttonClass, dangerButtonClass, FormMessage, secondaryButtonClass } from "./ui";
import { StepUpFields } from "./StepUpFields";

/** What a console action answers: done, a problem, or "a fresh code first" (ask for it and send the same form again). */
export interface GuardedState {
  error?: string;
  done?: string;
  stepUp?: boolean;
}

export const idleState: GuardedState = {};

/**
 * Submits a form to a server action by hand, so what was typed stays when the answer is "a fresh code first" (a form
 * action clears its fields after every answer). The code the person types joins the form's own fields.
 */
export function useGuarded(run: (form: FormData) => Promise<GuardedState>, onDone?: () => void) {
  const [state, setState] = useState<GuardedState>(idleState);
  const [pending, start] = useTransition();
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    // The button that was pressed joins the fields (`intent`), so one dialog can offer more than one action.
    const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLElement | null;
    const form = new FormData(e.currentTarget, submitter);
    start(async () => {
      const next = await run(form);
      setState(next);
      if (next.done && !next.error) onDone?.();
    });
  };
  return { state, pending, submit, reset: () => setState(idleState) };
}

/**
 * A button that opens a dialog (a native `<dialog>`: focus stays inside, Esc closes) holding a form that is sent to a
 * server action. A sensitive answer ("a fresh code first") shows the code fields in place; on success the dialog closes
 * and the page's data is read again.
 */
export function GuardedDialog({
  language,
  trigger,
  triggerClassName,
  title,
  description,
  submitLabel,
  tone = "primary",
  run,
  stepUpWhy,
  wide,
  ariaLabel,
  children,
}: {
  language: Language;
  trigger: ReactNode;
  triggerClassName: string;
  title: string;
  description?: ReactNode;
  submitLabel: string;
  tone?: "primary" | "danger";
  run: (form: FormData) => Promise<GuardedState>;
  /** The words above the code fields. */
  stepUpWhy?: string;
  wide?: boolean;
  /** What a screen reader says for the button when its content is not words (a day of a calendar). */
  ariaLabel?: string;
  children?: ReactNode;
}) {
  const t = translator(language);
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const close = () => {
    dialog.current?.close();
    setOpen(false);
  };
  const { state, pending, submit, reset } = useGuarded(run, () => {
    close();
    router.refresh();
  });
  return (
    <>
      <button
        type="button"
        className={triggerClassName}
        aria-label={ariaLabel}
        onClick={() => {
          reset();
          setOpen(true);
          dialog.current?.showModal();
        }}
      >
        {trigger}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        onClose={() => setOpen(false)}
        className={`m-auto max-h-[calc(100dvh-2rem)] overflow-y-auto text-start rounded-xl bg-surface-raised p-6 text-fg shadow-overlay backdrop:bg-scrim sm:p-8 ${
          wide ? "w-[min(40rem,calc(100vw-2rem))]" : "w-[min(30rem,calc(100vw-2rem))]"
        }`}
      >
        {open ? (
          <form onSubmit={submit} className="flex flex-col gap-5">
            {/* Enter in a field presses the first submit button: make that the dialog's main action. */}
            <button type="submit" name="intent" value="primary" hidden tabIndex={-1} aria-hidden />
            <h2 id={titleId} className="bv-type-title1">
              {title}
            </h2>
            {description ? <div className="bv-type-body text-fg-muted">{description}</div> : null}
            {children}
            {state.stepUp ? (
              <StepUpFields language={language} why={stepUpWhy ?? t("access.member.stepUp")} />
            ) : null}
            <FormMessage error={state.error} />
            <div className="flex flex-wrap justify-end gap-3 pt-1">
              <button type="button" className={secondaryButtonClass} onClick={close}>
                {t("access.cancel")}
              </button>
              <button
                name="intent"
                value="primary"
                disabled={pending}
                className={tone === "danger" ? dangerButtonClass : buttonClass}
              >
                {submitLabel}
              </button>
            </div>
          </form>
        ) : null}
      </dialog>
    </>
  );
}
