"use server";

import { revalidatePath } from "next/cache";
import { localToInstant } from "@beavent/venue";
import { routeLanguage, translator } from "@/lib/i18n";
import { portalApi, problemMessage } from "@/lib/business/session";
import {
  actingClient,
  proofFrom,
  sendStepUpCode,
  stepUpClient,
  stepUpNeeded,
} from "@/lib/business/step-up";

// What an organizer does while an event runs (plan 6.6): pause, postpone, cancel, take one ticket back, and the
// attendee spreadsheet (which needs a fresh code).

export interface OpsState {
  error?: string;
  done?: string;
  /** The API wants a fresh one-time code first (cancel, postpone, take a ticket back): ask for it and send again. */
  stepUp?: boolean;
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
  if (!response.ok) return { error: problemMessage(error, language, t("events.ops.error")) };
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
  if (!response.ok) return { error: problemMessage(error, language, t("events.ops.error")) };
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
  const acting = await actingClient(language, proofFrom(form));
  if ("error" in acting) return { stepUp: true, error: acting.error };
  const { response, error } = await acting.api.POST("/v1/orgs/{orgId}/events/{eventId}/postpone", {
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
  if (!response.ok) {
    if (stepUpNeeded(error)) return { stepUp: true };
    return { error: problemMessage(error, language, t("events.ops.error")) };
  }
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
  const acting = await actingClient(language, proofFrom(form));
  if ("error" in acting) return { stepUp: true, error: acting.error };
  const { response, error } = await acting.api.POST("/v1/orgs/{orgId}/events/{eventId}/cancel", {
    params: { path: { orgId, eventId } },
    body: {
      occurrenceId: text(form, "occurrenceId") || undefined,
      reason: text(form, "reason") || undefined,
    },
  });
  if (!response.ok) {
    if (stepUpNeeded(error)) return { stepUp: true };
    return { error: problemMessage(error, language, t("events.ops.error")) };
  }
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
  const acting = await actingClient(language, proofFrom(form));
  if ("error" in acting) return { stepUp: true, error: acting.error };
  const { response, error } = await acting.api.POST(
    "/v1/orgs/{orgId}/events/{eventId}/tickets/{ticketId}/void",
    {
      params: { path: { orgId, eventId, ticketId } },
      body: { reason },
    },
  );
  if (!response.ok) {
    if (stepUpNeeded(error)) return { stepUp: true };
    return { error: problemMessage(error, language, t("events.ops.error")) };
  }
  revalidatePath(page(language, orgId, eventId));
  return { done: t("events.ops.void.done") };
}

// --- the spreadsheet: two steps in one form, a fresh code and then the file -----------------------------------------

export interface ExportState {
  challengeId?: string;
  sentTo?: string;
  error?: string;
  /** A code went out a moment ago: the seconds to wait before asking again, at most (the form counts them down). */
  wait?: number;
  /** The file, once the code was right. */
  csv?: string;
  filename?: string;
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
    const sent = await sendStepUpCode(language);
    return "error" in sent ? { error: sent.error, wait: sent.wait } : sent;
  }
  const stepped = await stepUpClient(language, state.challengeId, text(form, "code"));
  if ("error" in stepped) return { ...state, error: stepped.error };
  const fresh = stepped.api;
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
