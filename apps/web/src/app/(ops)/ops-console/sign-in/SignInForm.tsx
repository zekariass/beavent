"use client";

import { useActionState } from "react";
import { useAdminT } from "@/components/ops/AdminLanguage";
import { requestCode, verifyCode, type SignInState } from "./actions";

const input =
  "min-h-12 w-full rounded-lg border border-border-strong bg-surface-raised px-4 text-base outline-none focus:border-primary focus:ring-1 focus:ring-primary";
const button =
  "inline-flex w-full min-h-12 items-center justify-center rounded-lg bg-brand-gradient px-5 font-semibold text-on-gradient hover:opacity-90 disabled:opacity-50";

export function SignInForm() {
  const { t } = useAdminT();
  const [state, action, pending] = useActionState(
    async (previous: SignInState, form: FormData): Promise<SignInState> =>
      previous.step === "identify" ? requestCode(previous, form) : verifyCode(previous, form),
    { step: "identify" } as SignInState,
  );
  return (
    <form action={action} className="flex flex-col gap-4">
      {state.step === "identify" ? (
        <label className="bv-type-label flex flex-col gap-2">
          {t("admin.signIn.destination")}
          <input
            name="destination"
            required
            autoComplete="username"
            placeholder={t("admin.signIn.placeholder")}
            className={input}
          />
        </label>
      ) : (
        <label className="bv-type-label flex flex-col gap-2">
          {t("admin.signIn.codeSentTo", { destination: state.destination ?? "" })}
          <input
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            required
            className={input}
          />
        </label>
      )}
      {state.error && (
        <p role="alert" className="bv-type-label text-danger">
          {state.error}
        </p>
      )}
      <button type="submit" disabled={pending} className={button}>
        {state.step === "identify" ? t("admin.signIn.send") : t("admin.signIn.submit")}
      </button>
    </form>
  );
}
