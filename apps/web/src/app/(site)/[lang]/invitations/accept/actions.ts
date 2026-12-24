"use server";

import { createApiClient } from "@beavent/api-client";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ACCESS_COOKIE, API_URL, REFRESH_COOKIE } from "@/lib/business/session";

export type AnswerResult = { ok: true } | { ok: false; reason: "gone" | "limit" | "error" };

async function signedInApi(language: string) {
  const token = (await cookies()).get(ACCESS_COOKIE)?.value;
  if (!token) return null;
  return createApiClient({
    baseUrl: API_URL,
    getAccessToken: () => token,
    getLanguage: () => language,
  });
}

const here = (language: string, token: string) =>
  `/${language}/invitations/accept?token=${encodeURIComponent(token)}`;

/**
 * Accepts as the person signed in to the business console. A role with work in the web console lands in it; a
 * door role stays on the page, which then says to open the Beavent Business app.
 */
export async function acceptInvitation(
  language: string,
  token: string,
  appOnly: boolean,
): Promise<AnswerResult> {
  const api = await signedInApi(language);
  if (!api) redirect(here(language, token));
  const { response } = await api.POST("/v1/invitations/accept", { body: { token } });
  // Already a member (409) is where accepting would have led too.
  if (response.ok || response.status === 409) {
    if (appOnly) return { ok: true };
    const preview = await api.POST("/v1/invitations/preview", { body: { token } });
    const orgId = preview.data?.orgId;
    const me = orgId ? await api.GET("/v1/me") : null;
    const membership = me?.data?.memberships.find((m) => m.orgId === orgId);
    if (!membership) redirect(`/${language}/business/orgs`);
    // Like the business list: organizer-only businesses open on their events, the rest on the service menu.
    const organizerOnly =
      membership.capabilities.includes("EVENTS") &&
      !membership.capabilities.includes("APPOINTMENTS") &&
      !membership.capabilities.includes("CLASSES");
    redirect(
      `/${language}/business/o/${membership.orgId}/${organizerOnly ? "events" : "services"}`,
    );
  }
  return answerFailure(response.status);
}

export async function declineInvitation(language: string, token: string): Promise<AnswerResult> {
  const api = await signedInApi(language);
  if (!api) redirect(here(language, token));
  const { response } = await api.POST("/v1/invitations/decline", { body: { token } });
  return response.ok ? { ok: true } : answerFailure(response.status);
}

function answerFailure(status: number): AnswerResult {
  // 403 (someone else's invitation) and 404 (no longer open): the page shows why once it is read again.
  if (status === 403 || status === 404) return { ok: false, reason: "gone" };
  if (status === 429) return { ok: false, reason: "limit" };
  return { ok: false, reason: "error" };
}

/** Signs out of the business console and comes back to the invitation, to sign in with the number it was sent to. */
export async function signOutForInvitation(language: string, token: string): Promise<void> {
  const api = await signedInApi(language);
  if (api) await api.POST("/v1/auth/logout", { body: { allSessions: false } });
  const jar = await cookies();
  jar.delete(ACCESS_COOKIE);
  jar.delete(REFRESH_COOKIE);
  redirect(here(language, token));
}
