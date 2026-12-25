"use server";

import { revalidatePath } from "next/cache";
import type { ReviewScope } from "@beavent/venue";
import { routeLanguage, translator } from "@/lib/i18n";
import { portalApi, problemMessage } from "@/lib/business/session";

export interface ReviewState {
  error?: string;
  done?: string;
}

const refresh = (language: string, orgId: string) =>
  revalidatePath(`/${language}/business/o/${orgId}/reviews`);

/** Answers a review (of a place or of an event), or replaces the answer. */
export async function reply(
  language: string,
  orgId: string,
  scope: ReviewScope,
  reviewId: string,
  _: ReviewState,
  form: FormData,
): Promise<ReviewState> {
  const t = translator(routeLanguage(language));
  const body = String(form.get("body") ?? "").trim();
  if (!body) return { error: t("portal.reviews.replyLabel") };
  const api = await portalApi(language);
  const params = { path: { orgId, reviewId } };
  const { data, error } =
    scope === "events"
      ? await api.PUT("/v1/orgs/{orgId}/event-reviews/{reviewId}/response", {
          params,
          body: { body },
        })
      : await api.PUT("/v1/orgs/{orgId}/reviews/{reviewId}/response", { params, body: { body } });
  if (!data) return { error: problemMessage(error, language, t("portal.reviews.error")) };
  refresh(language, orgId);
  return {};
}

/** Takes the answer back. */
export async function removeReply(
  language: string,
  orgId: string,
  scope: ReviewScope,
  reviewId: string,
): Promise<ReviewState> {
  const t = translator(routeLanguage(language));
  const api = await portalApi(language);
  const params = { path: { orgId, reviewId } };
  const { data, error } =
    scope === "events"
      ? await api.DELETE("/v1/orgs/{orgId}/event-reviews/{reviewId}/response", { params })
      : await api.DELETE("/v1/orgs/{orgId}/reviews/{reviewId}/response", { params });
  if (!data) return { error: problemMessage(error, language, t("portal.reviews.error")) };
  refresh(language, orgId);
  return {};
}

/** Asks platform staff to look at a review (the reasons are the same for places and events). */
export async function report(
  language: string,
  orgId: string,
  scope: ReviewScope,
  reviewId: string,
  _: ReviewState,
  form: FormData,
): Promise<ReviewState> {
  const t = translator(routeLanguage(language));
  const reason = String(form.get("reason") ?? "OTHER") as
    "INAPPROPRIATE" | "HARASSMENT" | "MISLEADING_PRICE" | "UNSAFE" | "OTHER";
  const details = String(form.get("details") ?? "").trim();
  const api = await portalApi(language);
  const params = { path: { orgId, reviewId } };
  const body = { reason, details: details || undefined };
  const { data, error } =
    scope === "events"
      ? await api.POST("/v1/orgs/{orgId}/event-reviews/{reviewId}/report", { params, body })
      : await api.POST("/v1/orgs/{orgId}/reviews/{reviewId}/report", { params, body });
  if (!data) return { error: problemMessage(error, language, t("portal.reviews.error")) };
  refresh(language, orgId);
  return { done: t("portal.reviews.reported") };
}
