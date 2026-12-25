"use server";

import { revalidatePath } from "next/cache";
import { portalApi, problemMessage } from "@/lib/business/session";
import { routeLanguage, translator } from "@/lib/i18n";
import { phoneFrom } from "@/lib/phone";

export interface SettingsState {
  error?: string;
  done?: string;
}

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();
const path = (language: string, orgId: string) => `/${language}/business/o/${orgId}/settings`;
/** The cover and the gallery are also edited from the event-services profile (its checklist reads them). */
const alsoVendors = (language: string, orgId: string) =>
  revalidatePath(`/${language}/business/o/${orgId}/vendors`, "layout");

/** The two descriptions of a picture or of the business, as the form has them (blank ones are left out). */
function perLanguage(form: FormData, prefix: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const lang of ["am", "en"] as const) {
    const value = text(form, `${prefix}_${lang}`);
    if (value) out[lang] = value;
  }
  return out;
}

/** The organization with the version a change is made against (a change to a newer version is refused). */
async function current(language: string, orgId: string) {
  const api = await portalApi(language);
  const got = await api.GET("/v1/orgs/{orgId}", { params: { path: { orgId } } });
  return { api, got, etag: got.response.headers.get("etag") ?? `"${got.data?.version ?? 0}"` };
}

/** Name, description, contact details and website of the organization. */
export async function saveOrganization(
  language: string,
  orgId: string,
  _: SettingsState,
  form: FormData,
): Promise<SettingsState> {
  const t = translator(routeLanguage(language));
  const phoneText = text(form, "contactPhone");
  const typed = phoneText ? phoneFrom(language, phoneText) : null;
  if (typed && !typed.ok) return { error: typed.message };
  const website = text(form, "websiteUrl");
  if (website && !/^https?:\/\/\S+$/i.test(website)) {
    return { error: t("settings.org.badWebsite") };
  }
  const { api, got, etag } = await current(language, orgId);
  if (!got.data) return { error: problemMessage(got.error, language) };
  const { response, error } = await api.PATCH("/v1/orgs/{orgId}", {
    params: { path: { orgId }, header: { "If-Match": etag } },
    body: {
      displayName: text(form, "displayName"),
      descriptionI18n: perLanguage(form, "description"),
      contactEmail: text(form, "contactEmail") || null,
      contactPhone: typed?.ok ? typed.phone : null,
      websiteUrl: website || null,
    },
  });
  if (!response.ok) return { error: problemMessage(error, language, t("settings.error")) };
  revalidatePath(path(language, orgId));
  alsoVendors(language, orgId);
  return { done: t("settings.org.saved") };
}

const COVER_TYPES = ["image/jpeg", "image/png"];
const COVER_MAX_BYTES = 10 * 1024 * 1024;

/**
 * Uploads the cover picture (COVER, JPEG or PNG up to 10 MB), waits for it to be checked and processed, and sets it with
 * its description in each language. Nothing is changed unless every step worked.
 */
export async function uploadCover(
  language: string,
  orgId: string,
  _: SettingsState,
  form: FormData,
): Promise<SettingsState> {
  const t = translator(routeLanguage(language));
  const file = form.get("cover");
  if (!(file instanceof File) || file.size === 0) return { error: t("settings.cover.pick") };
  if (!COVER_TYPES.includes(file.type)) return { error: t("settings.cover.wrongType") };
  if (file.size > COVER_MAX_BYTES) return { error: t("settings.cover.tooLarge") };
  const api = await portalApi(language);
  const started = await api.POST("/v1/orgs/{orgId}/files", {
    params: { path: { orgId } },
    body: {
      purpose: "COVER",
      contentType: file.type,
      sizeBytes: file.size,
      fileName: file.name.slice(0, 200),
    },
  });
  if (!started.data) {
    return { error: problemMessage(started.error, language, t("settings.cover.uploadFailed")) };
  }
  const { file: created, upload } = started.data;
  try {
    const sent = await fetch(upload.url, {
      method: upload.method,
      headers: upload.headers,
      body: new Uint8Array(await file.arrayBuffer()),
    });
    if (!sent.ok) return { error: t("settings.cover.uploadFailed") };
  } catch {
    return { error: t("settings.cover.uploadFailed") };
  }
  const completed = await api.POST("/v1/orgs/{orgId}/files/{fileId}/complete", {
    params: { path: { orgId, fileId: created.id } },
  });
  if (!completed.data) {
    return { error: problemMessage(completed.error, language, t("settings.cover.uploadFailed")) };
  }
  // Processing (scan, strip metadata, resize) runs in the background: wait a little for it.
  let status = completed.data.status;
  for (let i = 0; i < 15 && status !== "READY" && status !== "REJECTED"; i++) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const now = await api.GET("/v1/orgs/{orgId}/files/{fileId}", {
      params: { path: { orgId, fileId: created.id } },
    });
    status = now.data?.status ?? status;
  }
  if (status === "REJECTED") return { error: t("settings.cover.rejected") };
  if (status !== "READY") return { error: t("settings.cover.processing") };
  const { got, etag } = await current(language, orgId);
  if (!got.data) return { error: problemMessage(got.error, language) };
  const { response, error } = await api.PATCH("/v1/orgs/{orgId}", {
    params: { path: { orgId }, header: { "If-Match": etag } },
    body: { coverFileId: created.id, coverAltText: perLanguage(form, "alt") },
  });
  if (!response.ok) return { error: problemMessage(error, language, t("settings.error")) };
  revalidatePath(path(language, orgId));
  alsoVendors(language, orgId);
  return { done: t("settings.cover.saved") };
}

/** Changes only the description of the picture that is the cover now. */
export async function saveCoverAlt(
  language: string,
  orgId: string,
  _: SettingsState,
  form: FormData,
): Promise<SettingsState> {
  const t = translator(routeLanguage(language));
  const { api, got, etag } = await current(language, orgId);
  if (!got.data) return { error: problemMessage(got.error, language) };
  const { response, error } = await api.PATCH("/v1/orgs/{orgId}", {
    params: { path: { orgId }, header: { "If-Match": etag } },
    body: { coverAltText: perLanguage(form, "alt") },
  });
  if (!response.ok) return { error: problemMessage(error, language, t("settings.error")) };
  revalidatePath(path(language, orgId));
  alsoVendors(language, orgId);
  return { done: t("settings.cover.altSaved") };
}

/** Takes the cover picture away (its description goes with it). */
export async function removeCover(language: string, orgId: string): Promise<SettingsState> {
  const t = translator(routeLanguage(language));
  const { api, got, etag } = await current(language, orgId);
  if (!got.data) return { error: problemMessage(got.error, language) };
  const { response, error } = await api.PATCH("/v1/orgs/{orgId}", {
    params: { path: { orgId }, header: { "If-Match": etag } },
    body: { coverFileId: null },
  });
  if (!response.ok) return { error: problemMessage(error, language, t("settings.error")) };
  revalidatePath(path(language, orgId));
  alsoVendors(language, orgId);
  return { done: t("settings.cover.removed") };
}

/** The parts a person chooses between when they sign up and later here; staff may have switched on others (kept as they are). */
const CHOOSABLE = ["APPOINTMENTS", "EVENTS", "VENDOR"] as const;

/**
 * What the business does on Beavent: the chosen parts replace the three choices, any other capability staff switched on
 * stays. The API takes the full set and applies it at once (no review); a part the market has not opened is refused.
 */
export async function saveWhatYouDo(
  language: string,
  orgId: string,
  _: SettingsState,
  form: FormData,
): Promise<SettingsState> {
  const t = translator(routeLanguage(language));
  const chosen = form
    .getAll("does")
    .map(String)
    .filter((c) => (CHOOSABLE as readonly string[]).includes(c));
  const { api, got } = await current(language, orgId);
  if (!got.data) return { error: problemMessage(got.error, language) };
  const kept = got.data.capabilities.filter((c) => !(CHOOSABLE as readonly string[]).includes(c));
  const capabilities = [...kept, ...chosen];
  if (capabilities.length === 0) return { error: t("portal.onboarding.does.required") };
  const { response, error } = await api.PUT("/v1/orgs/{orgId}/capabilities", {
    params: { path: { orgId } },
    body: { capabilities },
  });
  if (!response.ok) return { error: problemMessage(error, language, t("settings.error")) };
  // The sidebar groups follow the capabilities: refresh the whole console.
  revalidatePath(`/${language}/business/o/${orgId}`, "layout");
  return { done: t("settings.does.saved") };
}
