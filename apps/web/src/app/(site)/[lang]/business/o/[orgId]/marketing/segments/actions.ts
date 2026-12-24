"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { Schemas } from "@beavent/api-client";
import { routeLanguage, translator } from "@/lib/i18n";
import { portalApi, problemMessage } from "@/lib/business/session";

export type SegmentRules = Schemas["SegmentRules"];
export type SegmentPreview = Schemas["SegmentPreview"];

export interface SegmentState {
  error?: string;
  done?: string;
}

const base = (language: string, orgId: string) => `/${language}/business/o/${orgId}/marketing`;

/**
 * Saves a segment. A new one opens its page; a changed one stays on the page. The count beside the form is the live
 * preview of the fields (`previewRules`), so it needs no refresh after a save.
 */
export async function saveSegment(
  language: string,
  orgId: string,
  segmentId: string | null,
  name: string,
  rules: SegmentRules,
): Promise<SegmentState> {
  const t = translator(routeLanguage(language));
  const api = await portalApi(language);
  const body = { name: name.trim(), rules };
  const { data, error } = segmentId
    ? await api.PUT("/v1/orgs/{orgId}/marketing/segments/{segmentId}", {
        params: { path: { orgId, segmentId } },
        body,
      })
    : await api.POST("/v1/orgs/{orgId}/marketing/segments", {
        params: { path: { orgId } },
        body,
      });
  if (!data) return { error: problemMessage(error, language, t("portal.marketing.error")) };
  revalidatePath(`${base(language, orgId)}/segments`);
  if (!segmentId) redirect(`${base(language, orgId)}/segments/${data.id}`);
  return { done: t("portal.marketing.segments.saved") };
}

/** Counts the clients a saved segment selects and who a message would reach on each channel, with a few masked samples. */
export async function previewSegment(
  language: string,
  orgId: string,
  segmentId: string,
): Promise<{ preview?: SegmentPreview; error?: string }> {
  const t = translator(routeLanguage(language));
  const { data, error } = await (
    await portalApi(language)
  ).GET("/v1/orgs/{orgId}/marketing/segments/{segmentId}/preview", {
    params: { path: { orgId, segmentId } },
  });
  return data
    ? { preview: data }
    : { error: problemMessage(error, language, t("portal.marketing.error")) };
}

/**
 * The same answer for rules that are not saved yet (`POST .../segments/preview`): nothing is saved and no kept count
 * changes. The builder calls it while the fields are typed. Returns the text of a problem, never contact details.
 */
export async function previewRules(
  language: string,
  orgId: string,
  rules: SegmentRules,
): Promise<{ preview?: SegmentPreview; error?: string }> {
  const t = translator(routeLanguage(language));
  const { data, error } = await (
    await portalApi(language)
  ).POST("/v1/orgs/{orgId}/marketing/segments/preview", {
    params: { path: { orgId } },
    body: { rules },
  });
  return data
    ? { preview: data }
    : { error: problemMessage(error, language, t("portal.marketing.error")) };
}

/** Deletes a segment; the API refuses (409) while an unsent campaign or an automation still uses it. */
export async function deleteSegment(
  language: string,
  orgId: string,
  segmentId: string,
): Promise<SegmentState> {
  const t = translator(routeLanguage(language));
  const { response, error } = await (
    await portalApi(language)
  ).DELETE("/v1/orgs/{orgId}/marketing/segments/{segmentId}", {
    params: { path: { orgId, segmentId } },
  });
  if (!response.ok) {
    return {
      error:
        response.status === 409
          ? t("portal.marketing.segments.inUse")
          : problemMessage(error, language, t("portal.marketing.error")),
    };
  }
  revalidatePath(`${base(language, orgId)}/segments`);
  redirect(`${base(language, orgId)}/segments`);
}
