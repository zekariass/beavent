"use server";

import { revalidatePath } from "next/cache";
import { portalApi, problemMessage } from "@/lib/business/session";
import { addDays, addisInstant, isIsoDate } from "@/lib/business/zone";
import { routeLanguage, translator } from "@/lib/i18n";

export interface TimeOffState {
  error?: string;
  done?: string;
}

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();
const KINDS = ["ANNUAL", "SICK", "UNPAID", "TRAINING", "PUBLIC_HOLIDAY", "OTHER"] as const;
const path = (language: string, orgId: string) => `/${language}/business/o/${orgId}/rota/time-off`;

/** Time off for whole days: from the start of the first day to the end of the last one (Addis Ababa). */
export async function addTimeOff(
  language: string,
  orgId: string,
  _: TimeOffState,
  form: FormData,
): Promise<TimeOffState> {
  const t = translator(routeLanguage(language));
  const staffId = text(form, "staffId");
  if (!staffId) return { error: t("catalogue.timeOff.needStaff") };
  const from = text(form, "from");
  const to = text(form, "to") || from;
  if (!isIsoDate(from) || !isIsoDate(to) || to < from) {
    return { error: t("catalogue.timeOff.badRange") };
  }
  const kind = KINDS.find((k) => k === text(form, "kind")) ?? "OTHER";
  const reason = text(form, "reason");
  const { data, error } = await (
    await portalApi(language)
  ).POST("/v1/orgs/{orgId}/time-off", {
    params: { path: { orgId } },
    body: {
      staffId,
      kind,
      startsAt: addisInstant(from, "00:00"),
      endsAt: addisInstant(addDays(to, 1), "00:00"),
      ...(reason ? { reason } : {}),
    },
  });
  if (!data) return { error: problemMessage(error, language, t("catalogue.timeOff.error")) };
  revalidatePath(path(language, orgId));
  return { done: t("catalogue.timeOff.added") };
}

/** Approves or declines time that was asked for. */
export async function decideTimeOff(
  language: string,
  orgId: string,
  timeOffId: string,
  decision: "APPROVE" | "REJECT",
): Promise<TimeOffState> {
  const t = translator(routeLanguage(language));
  const { data, error } = await (
    await portalApi(language)
  ).POST("/v1/orgs/{orgId}/time-off/{timeOffId}/decision", {
    params: { path: { orgId, timeOffId } },
    body: { decision },
  });
  if (!data) return { error: problemMessage(error, language, t("catalogue.timeOff.error")) };
  revalidatePath(path(language, orgId));
  return { done: t("catalogue.timeOff.decided") };
}

export async function cancelTimeOff(
  language: string,
  orgId: string,
  timeOffId: string,
): Promise<TimeOffState> {
  const t = translator(routeLanguage(language));
  const { response, error } = await (
    await portalApi(language)
  ).DELETE("/v1/orgs/{orgId}/time-off/{timeOffId}", { params: { path: { orgId, timeOffId } } });
  if (!response.ok) return { error: problemMessage(error, language, t("catalogue.timeOff.error")) };
  revalidatePath(path(language, orgId));
  return { done: t("catalogue.timeOff.cancelled") };
}
