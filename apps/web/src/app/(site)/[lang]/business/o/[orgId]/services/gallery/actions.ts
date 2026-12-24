"use server";

import { revalidatePath } from "next/cache";
import { portalApi, problemMessage } from "@/lib/business/session";
import { routeLanguage, translator } from "@/lib/i18n";

export interface GalleryState {
  error?: string;
  done?: string;
}

const TYPES = ["image/jpeg", "image/png"];
const MAX_BYTES = 10 * 1024 * 1024;
const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();
const path = (language: string, orgId: string) =>
  `/${language}/business/o/${orgId}/services/gallery`;

/**
 * Uploads a picture (GALLERY, JPEG or PNG up to 10 MB), waits for it to be checked and processed, and adds it to the
 * public gallery with its description in each language. Nothing is added unless every step worked.
 */
export async function addPhoto(
  language: string,
  orgId: string,
  sortOrder: number,
  _: GalleryState,
  form: FormData,
): Promise<GalleryState> {
  const t = translator(routeLanguage(language));
  const file = form.get("photo");
  if (!(file instanceof File) || file.size === 0) return { error: t("catalogue.gallery.pick") };
  if (!TYPES.includes(file.type)) return { error: t("catalogue.gallery.wrongType") };
  if (file.size > MAX_BYTES) return { error: t("catalogue.gallery.tooLarge") };
  const api = await portalApi(language);
  const started = await api.POST("/v1/orgs/{orgId}/files", {
    params: { path: { orgId } },
    body: {
      purpose: "GALLERY",
      contentType: file.type,
      sizeBytes: file.size,
      fileName: file.name.slice(0, 200),
    },
  });
  if (!started.data) {
    return { error: problemMessage(started.error, language, t("catalogue.gallery.uploadFailed")) };
  }
  const { file: created, upload } = started.data;
  try {
    const sent = await fetch(upload.url, {
      method: upload.method,
      headers: upload.headers,
      body: new Uint8Array(await file.arrayBuffer()),
    });
    if (!sent.ok) return { error: t("catalogue.gallery.uploadFailed") };
  } catch {
    return { error: t("catalogue.gallery.uploadFailed") };
  }
  const completed = await api.POST("/v1/orgs/{orgId}/files/{fileId}/complete", {
    params: { path: { orgId, fileId: created.id } },
  });
  if (!completed.data) {
    return {
      error: problemMessage(completed.error, language, t("catalogue.gallery.uploadFailed")),
    };
  }
  // Processing (scan, strip metadata, resize) runs in the background: wait a little for it.
  let status = completed.data.status;
  for (let i = 0; i < 15 && status !== "READY" && status !== "REJECTED"; i++) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const current = await api.GET("/v1/orgs/{orgId}/files/{fileId}", {
      params: { path: { orgId, fileId: created.id } },
    });
    status = current.data?.status ?? status;
  }
  if (status === "REJECTED") return { error: t("catalogue.gallery.rejected") };
  if (status !== "READY") return { error: t("catalogue.gallery.processing") };
  const altText: Record<string, string> = {};
  if (text(form, "alt_am")) altText.am = text(form, "alt_am");
  if (text(form, "alt_en")) altText.en = text(form, "alt_en");
  const added = await api.POST("/v1/orgs/{orgId}/gallery", {
    params: { path: { orgId } },
    body: { fileId: created.id, altText, sortOrder },
  });
  if (!added.data) {
    return { error: problemMessage(added.error, language, t("catalogue.gallery.error")) };
  }
  revalidatePath(path(language, orgId));
  revalidatePath(`/${language}/business/o/${orgId}/vendors`, "layout");
  return { done: t("catalogue.gallery.added") };
}

/** Takes a picture out of the gallery. */
export async function removePhoto(
  language: string,
  orgId: string,
  itemId: string,
): Promise<GalleryState> {
  const t = translator(routeLanguage(language));
  const { response, error } = await (
    await portalApi(language)
  ).DELETE("/v1/orgs/{orgId}/gallery/{itemId}", { params: { path: { orgId, itemId } } });
  if (!response.ok) return { error: problemMessage(error, language, t("catalogue.gallery.error")) };
  revalidatePath(path(language, orgId));
  revalidatePath(`/${language}/business/o/${orgId}/vendors`, "layout");
  return { done: t("catalogue.gallery.removed") };
}
