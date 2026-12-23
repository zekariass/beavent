"use client";

import { usePathname, useRouter } from "next/navigation";
import { useActionState, useEffect, useId, useRef, type ReactNode } from "react";

export interface ActionState {
  error?: string;
  /** A short code the page turns into a sentence (`?done=<code>`). */
  done?: string;
}

const base =
  "inline-flex min-h-12 items-center justify-center rounded-lg px-4 py-2 font-medium disabled:opacity-50";
const tones = {
  primary: `${base} bg-primary text-on-primary hover:bg-primary-pressed`,
  danger: `${base} bg-danger text-on-danger hover:opacity-90`,
  quiet: `${base} border border-border-strong hover:bg-surface`,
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
        className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-lg border border-border-strong bg-background p-6 text-fg backdrop:bg-scrim"
      >
        <form action={formAction} className="flex flex-col gap-4 text-sm">
          <h2 id={titleId} className="bv-type-title2">
            {title}
          </h2>
          <div className="text-fg-muted">{description}</div>
          {children}
          {state.error && (
            <p role="alert" className="text-danger">
              {state.error}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-3">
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
    <label className="flex flex-col gap-1 text-fg">
      {label}
      <textarea
        name="reason"
        required
        minLength={min}
        maxLength={500}
        rows={3}
        className="rounded-lg border border-border-strong bg-background px-3 py-2"
      />
      {hint && <span className="text-xs text-fg-muted">{hint}</span>}
    </label>
  );
}
