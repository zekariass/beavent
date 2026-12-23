"use client";

import { usePathname, useRouter } from "next/navigation";
import { useActionState, useEffect, useId, useRef, type ReactNode } from "react";

export interface ActionState {
  error?: string;
  /** A short code the page turns into a sentence (`?done=<code>`). */
  done?: string;
}

const base =
  "inline-flex min-h-12 items-center justify-center rounded-lg px-5 py-2 font-semibold disabled:opacity-50";
const tones = {
  // The dialog's one main action: the brand gradient (a destructive one is solid danger).
  primary: `${base} bg-brand-gradient text-on-gradient hover:opacity-90`,
  danger: `${base} bg-danger text-on-danger hover:opacity-90`,
  quiet: `${base} border border-border-strong bg-surface-raised text-fg hover:bg-surface`,
};

/**
 * A button that opens a confirmation dialog (a native `<dialog>`: focus stays inside, Esc closes). The form inside is
 * sent to a server action; on success the dialog closes and the page reloads with `?done=<code>`.
 */
export function ActionDialog({
  trigger,
  title,
  description,
  submitLabel,
  cancelLabel,
  tone = "primary",
  triggerTone = "quiet",
  action,
  children,
}: {
  trigger: string;
  /** The page's one primary action may open its dialog from a primary button. */
  triggerTone?: "quiet" | "primary";
  title: string;
  description: ReactNode;
  submitLabel: string;
  cancelLabel: string;
  tone?: "primary" | "danger";
  action: (state: ActionState, form: FormData) => Promise<ActionState>;
  children?: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const pathname = usePathname();
  const titleId = useId();
  const [state, formAction, pending] = useActionState(action, {} as ActionState);
  useEffect(() => {
    if (!state.done) return;
    dialog.current?.close();
    router.replace(`${pathname}?done=${encodeURIComponent(state.done)}`);
  }, [state.done, pathname, router]);
  return (
    <>
      <button
        type="button"
        className={tones[triggerTone]}
        onClick={() => dialog.current?.showModal()}
      >
        {trigger}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        className="m-auto w-[min(30rem,calc(100vw-2rem))] rounded-xl bg-surface-raised p-8 text-fg backdrop:bg-scrim"
      >
        <form action={formAction} className="bv-type-body flex flex-col gap-4">
          <h2 id={titleId} className="bv-type-title1">
            {title}
          </h2>
          <div className="text-fg-muted">{description}</div>
          {children}
          {state.error && (
            <p role="alert" className="bv-type-label text-danger">
              {state.error}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-3 pt-2">
            <button type="button" className={tones.quiet} onClick={() => dialog.current?.close()}>
              {cancelLabel}
            </button>
            <button disabled={pending} className={tones[tone]}>
              {submitLabel}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}

/** The reason box every audited action asks for. */
export function ReasonField({
  label,
  hint,
  min = 5,
}: {
  label: string;
  hint?: string;
  min?: number;
}) {
  return (
    <label className="bv-type-label flex flex-col gap-2 text-fg">
      {label}
      <textarea
        name="reason"
        required
        minLength={min}
        maxLength={500}
        rows={2}
        className="rounded-lg border border-border-strong bg-surface-raised px-4 py-3 text-base font-normal outline-none focus:border-primary focus:ring-1 focus:ring-primary"
      />
      {hint && <span className="bv-type-caption font-normal text-fg-muted">{hint}</span>}
    </label>
  );
}
