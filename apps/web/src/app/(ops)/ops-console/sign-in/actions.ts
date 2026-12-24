"use server";

import { parsePhone } from "@beavent/i18n";
import { redirect } from "next/navigation";
import { problemText, publicApi, storeTokens } from "@/lib/ops/session";
import { adminPath } from "@/lib/admin-path";
import { adminT } from "@/lib/ops/language";

export interface SignInState {
  step: "identify" | "code";
  destination?: string;
  challengeId?: string;
  error?: string;
}

/** Sends a one-time code to the staff member's phone (SMS) or email address. */
export async function requestCode(_: SignInState, form: FormData): Promise<SignInState> {
  const input = String(form.get("destination") ?? "").trim();
  const byEmail = input.includes("@");
  const phone = byEmail ? null : parsePhone(input);
  if (phone && !phone.ok) return { step: "identify", error: (await adminT()).t("phone.invalid") };
  const destination = phone?.ok ? phone.e164 : input.toLowerCase();
  const { data, error } = await publicApi().POST("/v1/auth/otp/request", {
    body: byEmail
      ? {
          email: destination,
          purpose: "SIGN_IN",
          channel: "EMAIL",
          clientApp: "ADMIN_CONSOLE",
          language: "en",
        }
      : {
          phone: destination,
          purpose: "SIGN_IN",
          channel: "SMS",
          clientApp: "ADMIN_CONSOLE",
          language: "en",
        },
  });
  if (!data) return { step: "identify", error: problemText(error, "Could not send a code.") };
  return { step: "code", destination, challengeId: data.challengeId };
}

export async function verifyCode(state: SignInState, form: FormData): Promise<SignInState> {
  const { data, error } = await publicApi().POST("/v1/auth/otp/verify", {
    body: { challengeId: state.challengeId ?? "", code: String(form.get("code") ?? "").trim() },
  });
  if (!data)
    return { ...state, error: problemText(error, "The code is incorrect or has expired.") };
  await storeTokens(data.accessToken, data.refreshToken);
  redirect(adminPath());
}
