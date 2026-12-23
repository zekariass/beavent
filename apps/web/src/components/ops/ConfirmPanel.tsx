"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect } from "react";
import {
  confirmCode,
  sendConfirmationCode,
  type ConfirmState,
} from "@/app/(ops)/ops-console/(console)/confirm/actions";

export interface ConfirmText {
  /** The explanation above the form. */
  intro: string;
  /** Label of the code field; `{to}` stays out: the address is appended. */
  codeLabel: string;
  send: string;
  confirm: string;
}

/** "Confirm it's you": a fresh code unlocks sensitive actions for five minutes. `text` replaces the English wording. */
export function ConfirmPanel({ what, text }: { what: string; text?: ConfirmText }) {
  const router = useRouter();
  const [state, action, pending] = useActionState(
    async (previous: ConfirmState, form: FormData): Promise<ConfirmState> =>
      previous.challengeId ? confirmCode(previous, form) : sendConfirmationCode(),
    {} as ConfirmState,
  );
  useEffect(() => {
    if (state.confirmed) router.refresh();
  }, [state.confirmed, router]);
  return (
    <form
      action={action}
      className="bv-type-body mb-8 flex max-w-3xl flex-col gap-3 rounded-lg bg-warning-subtle p-5"
    >
      <p>
        {text?.intro ??
          `To ${what}, confirm it is you with a code sent to your phone or email. The confirmation lasts five minutes.`}
      </p>
      {state.challengeId && !state.confirmed && (
        <label className="bv-type-label flex flex-col gap-2">
          {text?.codeLabel ?? "Code sent to"} {state.sentTo}
          <input
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            required
            className="min-h-12 rounded-lg border border-border-strong bg-surface-raised px-4 outline-none focus:border-primary focus:ring-1 focus:ring-primary"
          />
        </label>
      )}
      {state.error && (
        <p role="alert" className="text-danger">
          {state.error}
        </p>
      )}
      <button
        disabled={pending || state.confirmed}
        className={`inline-flex min-h-11 items-center self-start rounded-lg px-5 font-semibold disabled:opacity-50 ${
          state.challengeId
            ? "bg-brand-gradient text-on-gradient hover:opacity-90"
            : "border border-border-strong bg-surface-raised text-fg hover:bg-surface"
        }`}
      >
        {state.challengeId ? (text?.confirm ?? "Confirm") : (text?.send ?? "Send code")}
      </button>
    </form>
  );
}
