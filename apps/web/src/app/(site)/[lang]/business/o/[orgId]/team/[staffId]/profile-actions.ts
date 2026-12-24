"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { portalApi, problemMessage } from "@/lib/business/session";
import { routeLanguage, translator } from "@/lib/i18n";
import { phoneFrom } from "@/lib/phone";

export interface ProfileState {
  error?: string;
  done?: string;
}

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

/**
 * Changes a team member's profile. The API replaces the whole profile, so what this form does not show (photo, bio,
 * employment type, price level, linked login …) is read again and sent back unchanged.
 */
export async function saveProfile(
  language: string,
  orgId: string,
  staffId: string,
  _: ProfileState,
  form: FormData,
): Promise<ProfileState> {
  const t = translator(routeLanguage(language));
  const api = await portalApi(language);
  const current = await api.GET("/v1/orgs/{orgId}/staff/{staffId}", {
    params: { path: { orgId, staffId } },
  });
  if (!current.data) {
    return { error: problemMessage(current.error, language, t("catalogue.staff.error")) };
  }
  const s = current.data;
  const phone = text(form, "phone") ? phoneFrom(language, text(form, "phone")) : null;
  if (phone && !phone.ok) return { error: phone.message };
  const { data, error } = await api.PUT("/v1/orgs/{orgId}/staff/{staffId}", {
    params: { path: { orgId, staffId }, header: { "If-Match": `"${s.version}"` } },
    body: {
      displayName: text(form, "displayName") || s.displayName,
      jobTitle: text(form, "jobTitle") || undefined,
      bio: s.bio,
      photoFileId: s.photoFileId,
      phone: phone?.ok ? phone.phone : undefined,
      email: text(form, "email") || undefined,
      employmentType: s.employmentType as "EMPLOYEE",
      pricingLevelId: s.pricingLevelId,
      memberId: s.memberId,
      isBookable: s.isBookable,
      bookableOnline: form.get("bookableOnline") === "on",
      languages: s.languages,
      calendarColor: s.calendarColor,
      sortOrder: s.sortOrder,
      startedOn: s.startedOn,
      locationIds: form.getAll("locationIds").map(String),
      serviceIds: form.getAll("serviceIds").map(String),
    },
  });
  if (!data) return { error: problemMessage(error, language, t("catalogue.staff.error")) };
  revalidatePath(`/${language}/business/o/${orgId}/team`);
  return { done: t("catalogue.staff.saved") };
}

/** Archives a team member (their past visits keep the name) and goes back to the team. */
export async function archiveStaff(
  language: string,
  orgId: string,
  staffId: string,
): Promise<ProfileState> {
  const t = translator(routeLanguage(language));
  const { response, error } = await (
    await portalApi(language)
  ).DELETE("/v1/orgs/{orgId}/staff/{staffId}", { params: { path: { orgId, staffId } } });
  if (!response.ok) return { error: problemMessage(error, language, t("catalogue.staff.error")) };
  revalidatePath(`/${language}/business/o/${orgId}/team`);
  redirect(`/${language}/business/o/${orgId}/team`);
}
