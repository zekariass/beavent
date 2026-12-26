// Server-only: the fresh one-time code that a customer's sensitive actions ask for (docs/03 §2.6) — downloading their
// data and deleting their account. The same flow as the business console's, for the WEB_MARKETPLACE session.
import type { ApiClient } from "@beavent/api-client";
import { classifyAuthProblem } from "./auth-problems";
import { apiWithToken, customerApi, storeCustomerRefresh } from "./session";

export type CodeSent =
  | { ok: true; challengeId: string; sentTo: string }
  | { ok: false; problem: "signedOut" | "noContact" | "send" }
  /** A code went to this number a moment ago: the seconds to wait before asking again, at most. */
  | { ok: false; problem: "wait"; seconds: number };

/** Sends a code to the signed-in person's verified phone (or, without one, their verified email). */
export async function sendCustomerStepUpCode(language: string): Promise<CodeSent> {
  const api = await customerApi(language);
  if (!api) return { ok: false, problem: "signedOut" };
  const { data: me } = await api.GET("/v1/me");
  if (!me) return { ok: false, problem: "signedOut" };
  const body =
    me.phone && me.phoneVerified
      ? {
          phone: me.phone,
          purpose: "STEP_UP" as const,
          channel: "SMS" as const,
          clientApp: "WEB_MARKETPLACE" as const,
          language,
        }
      : me.email && me.emailVerified
        ? {
            email: me.email,
            purpose: "STEP_UP" as const,
            channel: "EMAIL" as const,
            clientApp: "WEB_MARKETPLACE" as const,
            language,
          }
        : null;
  if (!body) return { ok: false, problem: "noContact" };
  const { data, error } = await api.POST("/v1/auth/otp/request", { body });
  if (!data) {
    const seconds = classifyAuthProblem(error).retryAfterSeconds;
    return seconds ? { ok: false, problem: "wait", seconds } : { ok: false, problem: "send" };
  }
  return {
    ok: true,
    challengeId: data.challengeId,
    sentTo: ("phone" in body ? body.phone : body.email) ?? "",
  };
}

/** Trades the code for a short-lived step-up client, for the one action that asked for it; null when it failed. */
export async function customerStepUpClient(
  language: string,
  challengeId: string,
  code: string,
): Promise<ApiClient | null> {
  const api = await customerApi(language);
  if (!api) return null;
  const { data } = await api.POST("/v1/auth/step-up", {
    body: { challengeId, code: code.trim() },
  });
  if (!data) return null;
  await storeCustomerRefresh(data.refreshToken);
  return apiWithToken(data.accessToken, language);
}
