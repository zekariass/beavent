// Server-only: the fresh one-time code that sensitive actions of the business console ask for (docs/03 §2.6).
import { cookies } from "next/headers";
import { createApiClient, type ApiClient } from "@beavent/api-client";
import { routeLanguage, translator } from "@/lib/i18n";
import { API_URL, REFRESH_COOKIE, cookieOptions, portalApi, problemText } from "./session";

export type CodeSent = { challengeId: string; sentTo: string } | { error: string };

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
  if (!data) return { error: problemText(error, t("events.ops.export.error.sendCode")) };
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
  const { data: stepped, error } = await (
    await portalApi(language)
  ).POST("/v1/auth/step-up", { body: { challengeId, code } });
  if (!stepped) return { error: problemText(error, t("events.ops.export.error.code")) };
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
