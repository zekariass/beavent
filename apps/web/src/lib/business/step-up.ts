// Server-only: the fresh one-time code that sensitive actions of the business console ask for (docs/03 §2.6).
import { cookies } from "next/headers";
import { createApiClient, isProblem, type ApiClient } from "@beavent/api-client";
import { classifyAuthProblem } from "@/lib/customer/auth-problems";
import { routeLanguage, translator } from "@/lib/i18n";
import { API_URL, REFRESH_COOKIE, cookieOptions, portalApi } from "./session";

export type CodeSent =
  | { challengeId: string; sentTo: string }
  /** `wait`: a code went to this number a moment ago; the seconds to wait before asking again, at most. */
  | { error: string; wait?: number };

/** Sends a fresh code to the signed-in person's verified phone (or, without one, their verified email). */
export async function sendStepUpCode(language: string): Promise<CodeSent> {
  const t = translator(routeLanguage(language));
  const api = await portalApi(language);
  const { data: me } = await api.GET("/v1/me");
  if (!me) return { error: t("events.ops.export.error.session") };
  const body =
    me.phone && me.phoneVerified
      ? {
          phone: me.phone,
          purpose: "STEP_UP" as const,
          channel: "SMS" as const,
          clientApp: "PARTNER_PORTAL" as const,
          language,
        }
      : me.email && me.emailVerified
        ? {
            email: me.email,
            purpose: "STEP_UP" as const,
            channel: "EMAIL" as const,
            clientApp: "PARTNER_PORTAL" as const,
            language,
          }
        : null;
  if (!body) return { error: t("events.ops.export.error.noContact") };
  const { data, error } = await api.POST("/v1/auth/otp/request", { body });
  // The API explains in English only; the page says it in the reader's language.
  if (!data) {
    const wait = classifyAuthProblem(error).retryAfterSeconds;
    return wait
      ? { error: t("auth.problem.rateLimitedWait"), wait }
      : { error: t("events.ops.export.error.sendCode") };
  }
  return {
    challengeId: data.challengeId,
    sentTo: ("phone" in body ? body.phone : body.email) ?? "",
  };
}

/** Trades the code for a short-lived step-up token; the client returned carries it for the one action. */
export async function stepUpClient(
  language: string,
  challengeId: string,
  code: string,
): Promise<{ api: ApiClient } | { error: string }> {
  const t = translator(routeLanguage(language));
  const { data: stepped } = await (
    await portalApi(language)
  ).POST("/v1/auth/step-up", { body: { challengeId, code } });
  if (!stepped) return { error: t("events.ops.export.error.code") };
  // Step-up rotates the session: keep the new refresh token, or the next refresh would look like token reuse.
  (await cookies()).set(REFRESH_COOKIE, stepped.refreshToken, cookieOptions(60 * 60 * 24 * 30));
  return {
    api: createApiClient({
      baseUrl: API_URL,
      getAccessToken: () => stepped.accessToken,
      getLanguage: () => language,
    }),
  };
}

/** The code a person typed and the challenge it answers; sent with the action that asked for it. */
export interface StepUpProof {
  challengeId: string;
  code: string;
}

/** True when the API answered that this action needs a fresh code first (`403 STEP_UP_REQUIRED`). */
export const stepUpNeeded = (error: unknown): boolean =>
  isProblem(error) && error.code === "STEP_UP_REQUIRED";

/** The proof a form carries in its `challengeId` and `code` fields, if both are filled in. */
export function proofFrom(form: FormData): StepUpProof | undefined {
  const challengeId = String(form.get("challengeId") ?? "").trim();
  const code = String(form.get("code") ?? "").trim();
  return challengeId && code ? { challengeId, code } : undefined;
}

/**
 * The client an action that may need a fresh code acts with: the signed-in session as it is, or, when the person has
 * typed a code, the short-lived step-up session that code was traded for.
 */
export async function actingClient(
  language: string,
  proof?: StepUpProof,
): Promise<{ api: ApiClient } | { error: string }> {
  if (!proof) return { api: await portalApi(language) };
  return stepUpClient(language, proof.challengeId, proof.code);
}
