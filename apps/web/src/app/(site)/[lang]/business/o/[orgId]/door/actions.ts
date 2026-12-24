"use server";

import { revalidatePath } from "next/cache";
import type { GuardedState } from "@/components/business/GuardedDialog";
import { routeLanguage, translator } from "@/lib/i18n";
import { portalApi, problemMessage } from "@/lib/business/session";
import { actingClient, proofFrom, stepUpNeeded } from "@/lib/business/step-up";

// Door devices and staff of one event (W-BC-26). Pairing codes are shown once, in the answer that makes them.

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();
/** Whole minutes from now, at least one (the page is rendered by the browser, so the server says it). */
const minutesUntil = (iso: string) =>
  Math.max(1, Math.round((Date.parse(iso) - Date.now()) / 60000));

const page = (language: string, orgId: string) => `/${language}/business/o/${orgId}/door`;

export interface PairState {
  error?: string;
  /** The code to type on the phone, shown once. */
  code?: {
    deviceId: string;
    gate: string;
    pairingCode: string;
    expiresAt: string;
    minutes: number;
  };
}

/** Registers a phone for the event (or one date of it) and answers with its one-time pairing code. */
export async function registerDevice(
  language: string,
  orgId: string,
  eventId: string,
  occurrenceId: string | null,
  _: PairState,
  form: FormData,
): Promise<PairState> {
  const t = translator(routeLanguage(language));
  const gate = text(form, "gateName");
  if (!gate) return { error: t("access.error") };
  const { data, error } = await (
    await portalApi(language)
  ).POST("/v1/orgs/{orgId}/events/{eventId}/devices", {
    params: { path: { orgId, eventId } },
    body: {
      name: gate,
      gateName: gate,
      staffName: text(form, "staffName") || undefined,
      occurrenceId: occurrenceId ?? undefined,
      offlineEnabled: form.get("offline") === "on",
    },
  });
  if (!data) return { error: problemMessage(error, language, t("access.error")) };
  revalidatePath(page(language, orgId));
  return {
    code: {
      deviceId: data.device.id,
      gate: data.device.gateName ?? data.device.name,
      pairingCode: data.pairingCode,
      expiresAt: data.pairingExpiresAt,
      minutes: minutesUntil(data.pairingExpiresAt),
    },
  };
}

/** A new code for a phone that is not paired yet (the old one stops working). */
export async function newPairingCode(
  language: string,
  orgId: string,
  eventId: string,
  deviceId: string,
): Promise<PairState> {
  const t = translator(routeLanguage(language));
  const { data, error } = await (
    await portalApi(language)
  ).POST("/v1/orgs/{orgId}/events/{eventId}/devices/{deviceId}/pairing-code", {
    params: { path: { orgId, eventId, deviceId } },
  });
  if (!data) return { error: problemMessage(error, language, t("access.error")) };
  revalidatePath(page(language, orgId));
  return {
    code: {
      deviceId,
      gate: data.device.gateName ?? data.device.name,
      pairingCode: data.pairingCode,
      expiresAt: data.pairingExpiresAt,
      minutes: minutesUntil(data.pairingExpiresAt),
    },
  };
}

export async function revokeDevice(
  language: string,
  orgId: string,
  eventId: string,
  deviceId: string,
  form: FormData,
): Promise<GuardedState> {
  const t = translator(routeLanguage(language));
  const { response, error } = await (
    await portalApi(language)
  ).POST("/v1/orgs/{orgId}/events/{eventId}/devices/{deviceId}/revoke", {
    params: { path: { orgId, eventId, deviceId } },
    body: { reason: text(form, "reason") || undefined },
  });
  if (!response.ok) return { error: problemMessage(error, language, t("access.error")) };
  revalidatePath(page(language, orgId));
  return { done: t("doorStaff.unpair.done") };
}

export async function assignStaff(
  language: string,
  orgId: string,
  eventId: string,
  form: FormData,
): Promise<GuardedState> {
  const t = translator(routeLanguage(language));
  const memberId = text(form, "memberId");
  const role = text(form, "role") as "EVENT_MANAGER" | "CHECK_IN" | "BOX_OFFICE";
  if (!memberId || !role) return { error: t("access.error") };
  const acting = await actingClient(language, proofFrom(form));
  if ("error" in acting) return { stepUp: true, error: acting.error };
  const { response, error } = await acting.api.POST("/v1/orgs/{orgId}/events/{eventId}/staff", {
    params: { path: { orgId, eventId } },
    body: { memberId, role, occurrenceId: text(form, "occurrenceId") || undefined },
  });
  if (!response.ok) {
    if (stepUpNeeded(error)) return { stepUp: true };
    return { error: problemMessage(error, language, t("access.error")) };
  }
  revalidatePath(page(language, orgId));
  return { done: t("doorStaff.staff.add") };
}

export async function unassignStaff(
  language: string,
  orgId: string,
  eventId: string,
  assignmentId: string,
  form: FormData,
): Promise<GuardedState> {
  const t = translator(routeLanguage(language));
  const acting = await actingClient(language, proofFrom(form));
  if ("error" in acting) return { stepUp: true, error: acting.error };
  const { response, error } = await acting.api.DELETE(
    "/v1/orgs/{orgId}/events/{eventId}/staff/{assignmentId}",
    { params: { path: { orgId, eventId, assignmentId } } },
  );
  if (!response.ok) {
    if (stepUpNeeded(error)) return { stepUp: true };
    return { error: problemMessage(error, language, t("access.error")) };
  }
  revalidatePath(page(language, orgId));
  return { done: t("doorStaff.staff.remove") };
}
