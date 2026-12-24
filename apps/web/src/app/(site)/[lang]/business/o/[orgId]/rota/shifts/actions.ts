"use server";

import { revalidatePath } from "next/cache";
import { portalApi, problemMessage } from "@/lib/business/session";
import { addisInstant, isClock, isIsoDate } from "@/lib/business/zone";
import { routeLanguage, translator } from "@/lib/i18n";

export interface ShiftState {
  error?: string;
  done?: string;
}

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();
const path = (language: string, orgId: string) => `/${language}/business/o/${orgId}/rota/shifts`;

/** A one-off shift on a day (it replaces that person's regular hours that day). */
export async function addShift(
  language: string,
  orgId: string,
  _: ShiftState,
  form: FormData,
): Promise<ShiftState> {
  const t = translator(routeLanguage(language));
  const staffId = text(form, "staffId");
  const locationId = text(form, "locationId");
  if (!staffId || !locationId) return { error: t("catalogue.shifts.needStaff") };
  const date = text(form, "date");
  const start = text(form, "start");
  const end = text(form, "end");
  if (!isIsoDate(date) || !isClock(start) || !isClock(end) || end <= start) {
    return { error: t("catalogue.shifts.badTime") };
  }
  const note = text(form, "note");
  const { data, error } = await (
    await portalApi(language)
  ).POST("/v1/orgs/{orgId}/shifts", {
    params: { path: { orgId } },
    body: {
      staffId,
      locationId,
      startsAt: addisInstant(date, start),
      endsAt: addisInstant(date, end),
      ...(note ? { note } : {}),
    },
  });
  if (!data) return { error: problemMessage(error, language, t("catalogue.shifts.error")) };
  revalidatePath(path(language, orgId));
  revalidatePath(`/${language}/business/o/${orgId}/rota`);
  return { done: t("catalogue.shifts.added") };
}

export async function cancelShift(
  language: string,
  orgId: string,
  shiftId: string,
): Promise<ShiftState> {
  const t = translator(routeLanguage(language));
  const { response, error } = await (
    await portalApi(language)
  ).DELETE("/v1/orgs/{orgId}/shifts/{shiftId}", { params: { path: { orgId, shiftId } } });
  if (!response.ok) return { error: problemMessage(error, language, t("catalogue.shifts.error")) };
  revalidatePath(path(language, orgId));
  revalidatePath(`/${language}/business/o/${orgId}/rota`);
  return { done: t("catalogue.shifts.cancelled") };
}
