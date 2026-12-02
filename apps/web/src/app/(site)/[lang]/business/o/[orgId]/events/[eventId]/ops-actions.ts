"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { createApiClient } from "@beavent/api-client";
import { localToInstant } from "@beavent/venue";
import { routeLanguage, translator } from "@/lib/i18n";
import {
  API_URL,
  REFRESH_COOKIE,
  cookieOptions,
  portalApi,
  problemText,
} from "@/lib/business/session";

// What an organizer does while an event runs (plan 6.6): pause, postpone, cancel, take one ticket back, and the
// attendee spreadsheet (which needs a fresh code).

export interface OpsState {
  error?: string;
  done?: string;
}

const page = (language: string, orgId: string, eventId: string) =>
  `/${language}/business/o/${orgId}/events/${eventId}`;
const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

export async function pauseSales(
  language: string,
  orgId: string,
  eventId: string,
  _: OpsState,
  form: FormData,
): Promise<OpsState> {
  const t = translator(routeLanguage(language));
  const { response, error } = await (
    await portalApi(language)
  ).POST("/v1/orgs/{orgId}/events/{eventId}/pause", {
    params: { path: { orgId, eventId } },
    body: { reason: text(form, "reason") || undefined },
  });
  if (!response.ok) return { error: problemText(error, t("events.ops.error")) };
  revalidatePath(page(language, orgId, eventId));
  return { done: t("events.ops.pause.done") };
}

export async function resumeSales(
  language: string,
  orgId: string,
  eventId: string,
): Promise<OpsState> {
  const t = translator(routeLanguage(language));
  const { response, error } = await (
    await portalApi(language)
  ).POST("/v1/orgs/{orgId}/events/{eventId}/resume", { params: { path: { orgId, eventId } } });
  if (!response.ok) return { error: problemText(error, t("events.ops.error")) };
  revalidatePath(page(language, orgId, eventId));
  return { done: t("events.ops.resume.done") };
}

/** A date moved to a new time, typed in the event's own time zone. */
export async function postponeDate(
  language: string,
  orgId: string,
  eventId: string,
  _: OpsState,
  form: FormData,
): Promise<OpsState> {
  const t = translator(routeLanguage(language));
  const zone = text(form, "timezone") || "Africa/Addis_Ababa";
  const startDate = text(form, "startDate");
  const startTime = text(form, "startTime");
  const endDate = text(form, "endDate") || startDate;
  const endTime = text(form, "endTime");
  const doorsTime = text(form, "doorsTime");
  if (!startDate || !startTime || !endTime) return { error: t("events.ops.error") };
  const days = Number(text(form, "refundWindowDays"));
  const { response, error } = await (
    await portalApi(language)
  ).POST("/v1/orgs/{orgId}/events/{eventId}/postpone", {
    params: { path: { orgId, eventId } },
    body: {
      occurrenceId: text(form, "occurrenceId") || undefined,
      startsAt: localToInstant(startDate, startTime, zone),
      endsAt: localToInstant(endDate, endTime, zone),
      doorsOpenAt: doorsTime ? localToInstant(startDate, doorsTime, zone) : undefined,
      refundWindowDays: text(form, "refundWindowDays") && Number.isInteger(days) ? days : undefined,
      reason: text(form, "reason") || undefined,
    },
  });
  if (!response.ok) return { error: problemText(error, t("events.ops.error")) };
  revalidatePath(page(language, orgId, eventId));
  return { done: t("events.ops.postpone.done") };
}

/** The event, or one date of it, is cancelled and everyone who paid is refunded. */
export async function cancelEvent(
  language: string,
  orgId: string,
  eventId: string,
  _: OpsState,
  form: FormData,
): Promise<OpsState> {
  const t = translator(routeLanguage(language));
  const { response, error } = await (
    await portalApi(language)
  ).POST("/v1/orgs/{orgId}/events/{eventId}/cancel", {
    params: { path: { orgId, eventId } },
    body: {
      occurrenceId: text(form, "occurrenceId") || undefined,
      reason: text(form, "reason") || undefined,
    },
  });
  if (!response.ok) return { error: problemText(error, t("events.ops.error")) };
  revalidatePath(page(language, orgId, eventId));
  return { done: t("events.ops.cancel.done") };
}

/** One ticket taken back by hand. */
export async function voidTicket(
  language: string,
  orgId: string,
  eventId: string,
  ticketId: string,
  _: OpsState,
  form: FormData,
): Promise<OpsState> {
  const t = translator(routeLanguage(language));
  const reason = text(form, "reason");
  if (!reason) return { error: t("events.ops.error") };
  const { response, error } = await (
    await portalApi(language)
  ).POST("/v1/orgs/{orgId}/events/{eventId}/tickets/{ticketId}/void", {
    params: { path: { orgId, eventId, ticketId } },
    body: { reason },
  });
  if (!response.ok) return { error: problemText(error, t("events.ops.error")) };
  revalidatePath(page(language, orgId, eventId));
  return { done: t("events.ops.void.done") };
}

// --- the spreadsheet: two steps in one form, a fresh code and then the file -----------------------------------------

export interface ExportState {
  challengeId?: string;
  sentTo?: string;
  error?: string;
  /** The file, once the code was right. */
  csv?: string;
  filename?: string;
}

/** Sends a fresh code to the signed-in person's verified phone (or, without one, their verified email). */
async function sendCode(language: string) {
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
  return { challengeId: data.challengeId, sentTo: "phone" in body ? body.phone : body.email };
}

/** Sends a code first; with the code, makes the file with the filters it was asked for (a query string). */
export async function exportAttendees(
  language: string,
  orgId: string,
  eventId: string,
  filters: string,
  state: ExportState,
  form: FormData,
): Promise<ExportState> {
  const t = translator(routeLanguage(language));
  if (!state.challengeId) {
    const sent = await sendCode(language);
    return "error" in sent && sent.error ? { error: sent.error } : sent;
  }
  const { data: stepped, error: stepError } = await (
    await portalApi(language)
  ).POST("/v1/auth/step-up", {
    body: { challengeId: state.challengeId, code: text(form, "code") },
  });
  if (!stepped) {
    return { ...state, error: problemText(stepError, t("events.ops.export.error.code")) };
  }
  // Step-up rotates the session: keep the new refresh token, or the next refresh would look like token reuse.
  (await cookies()).set(REFRESH_COOKIE, stepped.refreshToken, cookieOptions(60 * 60 * 24 * 30));
  const fresh = createApiClient({
    baseUrl: API_URL,
    getAccessToken: () => stepped.accessToken,
    getLanguage: () => language,
  });
  const query = new URLSearchParams(filters);
  const { data, response } = await fresh.GET("/v1/orgs/{orgId}/events/{eventId}/attendees/export", {
    params: {
      path: { orgId, eventId },
      query: {
        occurrenceId: query.get("occurrenceId") ?? undefined,
        ticketTypeId: query.get("ticketTypeId") ?? undefined,
        q: query.get("q") ?? undefined,
        status: (query.get("status") as "VALID" | null) ?? undefined,
        checkedIn: query.has("checkedIn") ? query.get("checkedIn") === "true" : undefined,
      },
    },
    parseAs: "text",
  });
  if (data === undefined || !response.ok) return { error: t("events.ops.export.error.file") };
  return { csv: data, filename: `attendees-${eventId}.csv` };
}
