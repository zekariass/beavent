"use server";

import { minorFromInput } from "@beavent/money";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { portalApi, problemMessage } from "@/lib/business/session";
import { routeLanguage, translator } from "@/lib/i18n";

export interface FormState {
  error?: string;
  done?: string;
}

export async function addSection(
  language: string,
  orgId: string,
  _: FormState,
  form: FormData,
): Promise<FormState> {
  const name = String(form.get("name") ?? "").trim();
  const { data, error } = await (
    await portalApi(language)
  ).POST("/v1/orgs/{orgId}/service-groups", {
    params: { path: { orgId } },
    body: { name: { [language]: name } },
  });
  if (!data) return { error: problemMessage(error, language) };
  revalidatePath(`/${language}/business/o/${orgId}/services`);
  return {};
}

export interface VariantRow {
  id?: string;
  name: string;
  durationMinutes: number;
  priceBirr: string;
}

/** Creates or replaces a service from the editor's JSON payload. */
export async function saveService(
  language: string,
  orgId: string,
  serviceId: string | null,
  version: number | null,
  _: FormState,
  form: FormData,
): Promise<FormState> {
  const payload = JSON.parse(String(form.get("payload") ?? "{}")) as {
    nameAm: string;
    nameEn: string;
    categoryId: string;
    groupId: string;
    locationIds: string[];
    variants: VariantRow[];
    requiresPatchTest: boolean;
    patchTestValidityDays: string;
  };
  const name: Record<string, string> = {};
  if (payload.nameAm.trim()) name.am = payload.nameAm.trim();
  if (payload.nameEn.trim()) name.en = payload.nameEn.trim();
  let variants;
  try {
    variants = payload.variants.map((v, i) => {
      const price = minorFromInput(v.priceBirr);
      if (price === null) throw new Error(`Price ${i + 1}`);
      return {
        ...(v.id ? { id: v.id } : {}),
        ...(v.name.trim() ? { name: { [language]: v.name.trim() } } : {}),
        durationMinutes: v.durationMinutes,
        priceType: price === 0 ? ("FREE" as const) : ("FIXED" as const),
        priceMinor: price,
        isDefault: i === 0,
      };
    });
  } catch (e) {
    return { error: `${(e as Error).message}: ?` };
  }
  const body = {
    categoryId: payload.categoryId,
    name,
    groupId: payload.groupId || null,
    locationIds: payload.locationIds,
    variants,
    requiresPatchTest: payload.requiresPatchTest,
    ...(payload.requiresPatchTest && Number(payload.patchTestValidityDays) > 0
      ? { patchTestValidityDays: Math.round(Number(payload.patchTestValidityDays)) }
      : {}),
  };
  const api = await portalApi(language);
  const result = serviceId
    ? await api.PUT("/v1/orgs/{orgId}/services/{serviceId}", {
        params: { path: { orgId, serviceId }, header: { "If-Match": `"${version}"` } },
        body,
      })
    : await api.POST("/v1/orgs/{orgId}/services", { params: { path: { orgId } }, body });
  if (!result.data) return { error: problemMessage(result.error, language) };
  revalidatePath(`/${language}/business/o/${orgId}/services`);
  redirect(`/${language}/business/o/${orgId}/services/${result.data.id}`);
}

export async function archiveService(
  language: string,
  orgId: string,
  serviceId: string,
): Promise<void> {
  await (
    await portalApi(language)
  ).DELETE("/v1/orgs/{orgId}/services/{serviceId}", {
    params: { path: { orgId, serviceId } },
  });
  redirect(`/${language}/business/o/${orgId}/services`);
}

/** Staff prices from inputs named price:<staffId>:<variantId>; other overrides (location, level) are kept. */
export async function saveStaffPrices(
  language: string,
  orgId: string,
  serviceId: string,
  _: FormState,
  form: FormData,
): Promise<FormState> {
  const api = await portalApi(language);
  const current = await api.GET("/v1/orgs/{orgId}/services/{serviceId}/prices", {
    params: { path: { orgId, serviceId } },
  });
  if (!current.data) return { error: problemMessage(current.error, language) };
  const items = current.data.items.filter((p) => !p.staffId);
  for (const [key, value] of form.entries()) {
    if (!key.startsWith("price:") || String(value).trim() === "") continue;
    const [, staffId, variantId] = key.split(":");
    const minor = minorFromInput(String(value));
    if (minor === null) return { error: `? ${value}` };
    items.push({ variantId: variantId!, staffId: staffId!, priceMinor: minor });
  }
  const { data, error } = await api.PUT("/v1/orgs/{orgId}/services/{serviceId}/prices", {
    params: { path: { orgId, serviceId } },
    body: { items },
  });
  if (!data) return { error: problemMessage(error, language) };
  revalidatePath(`/${language}/business/o/${orgId}/services/${serviceId}`);
  return { done: "✓" };
}

/** Renames a section (its name in each language), keeping its place in the menu. */
export async function renameSection(
  language: string,
  orgId: string,
  groupId: string,
  sortOrder: number,
  _: FormState,
  form: FormData,
): Promise<FormState> {
  const t = translator(routeLanguage(language));
  const name: Record<string, string> = {};
  for (const lang of ["en", "am"] as const) {
    const value = String(form.get(`name_${lang}`) ?? "").trim();
    if (value) name[lang] = value;
  }
  if (Object.keys(name).length === 0) return { error: t("catalogue.groups.needName") };
  const { data, error } = await (
    await portalApi(language)
  ).PUT("/v1/orgs/{orgId}/service-groups/{groupId}", {
    params: { path: { orgId, groupId } },
    body: { name, sortOrder },
  });
  if (!data) return { error: problemMessage(error, language, t("catalogue.groups.error")) };
  revalidatePath(`/${language}/business/o/${orgId}/services`);
  return { done: t("catalogue.common.saved") };
}

/** Deletes a section (the API refuses one that still holds services). */
export async function deleteSection(
  language: string,
  orgId: string,
  groupId: string,
): Promise<FormState> {
  const t = translator(routeLanguage(language));
  const { response, error } = await (
    await portalApi(language)
  ).DELETE("/v1/orgs/{orgId}/service-groups/{groupId}", { params: { path: { orgId, groupId } } });
  if (!response.ok) return { error: problemMessage(error, language, t("catalogue.groups.error")) };
  revalidatePath(`/${language}/business/o/${orgId}/services`);
  return { done: t("catalogue.groups.deleted") };
}
