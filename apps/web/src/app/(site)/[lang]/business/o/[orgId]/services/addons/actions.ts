"use server";

import { minorFromInput } from "@beavent/money";
import { revalidatePath } from "next/cache";
import { portalApi, problemMessage } from "@/lib/business/session";
import { routeLanguage, translator } from "@/lib/i18n";

export interface AddonState {
  error?: string;
  done?: string;
}

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();
const path = (language: string, orgId: string) => `/${language}/business/o/${orgId}/services/addons`;

/** Adds an add-on, or changes one (`addonId`): its name in each language, price and extra time. */
export async function saveAddon(
  language: string,
  orgId: string,
  addonId: string | null,
  _: AddonState,
  form: FormData,
): Promise<AddonState> {
  const t = translator(routeLanguage(language));
  const name: Record<string, string> = {};
  if (text(form, "nameAm")) name.am = text(form, "nameAm");
  if (text(form, "nameEn")) name.en = text(form, "nameEn");
  if (Object.keys(name).length === 0) return { error: t("catalogue.addons.needName") };
  const price = minorFromInput(text(form, "price"));
  if (price === null) return { error: t("catalogue.addons.badPrice") };
  const minutes = text(form, "duration") === "" ? 0 : Number(text(form, "duration"));
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > 480) {
    return { error: t("catalogue.addons.badDuration") };
  }
  const api = await portalApi(language);
  const body = { name, priceMinor: price, durationMinutes: minutes };
  const result = addonId
    ? await api.PUT("/v1/orgs/{orgId}/addons/{addonId}", {
        params: { path: { orgId, addonId } },
        body,
      })
    : await api.POST("/v1/orgs/{orgId}/addons", { params: { path: { orgId } }, body });
  if (!result.data) {
    return { error: problemMessage(result.error, language, t("catalogue.addons.error")) };
  }
  revalidatePath(path(language, orgId));
  return { done: t("catalogue.common.saved") };
}

/** Takes an add-on off the menu (it stays on past bookings). */
export async function archiveAddon(
  language: string,
  orgId: string,
  addonId: string,
): Promise<AddonState> {
  const t = translator(routeLanguage(language));
  const { response, error } = await (
    await portalApi(language)
  ).DELETE("/v1/orgs/{orgId}/addons/{addonId}", { params: { path: { orgId, addonId } } });
  if (!response.ok) return { error: problemMessage(error, language, t("catalogue.addons.error")) };
  revalidatePath(path(language, orgId));
  return { done: t("catalogue.addons.archived") };
}
