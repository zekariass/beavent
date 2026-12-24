"use server";

import type { Schemas } from "@beavent/api-client";
import { revalidatePath } from "next/cache";
import { customerApi, publicApi } from "@/lib/customer/session";

export type EventReviewPage = Schemas["PublicEventReviewPage"];
export type MyEventReview = Schemas["MyEventReview"];

/** What a change to an event review comes back with; `late`/`exists`/`hidden` say why a refusal was one. */
export type EventReviewResult =
  | { ok: true; review?: MyEventReview }
  | { ok: false; signedOut: boolean; late?: boolean; exists?: boolean; hidden?: boolean };

const failure = (status: number, edit: boolean): EventReviewResult => ({
  ok: false,
  signedOut: status === 401,
  late: status === 422,
  exists: status === 409 && !edit,
  hidden: status === 409 && edit,
});

/** The first or the next page of an event's published reviews. */
export async function loadEventReviews(
  language: string,
  organizer: string,
  event: string,
  options: { limit?: number; cursor?: string } = {},
): Promise<EventReviewPage | null> {
  const { data } = await publicApi(language)
    .GET("/v1/public/events/{organizerSlug}/{eventSlug}/reviews", {
      params: {
        path: { organizerSlug: organizer, eventSlug: event },
        query: { limit: options.limit ?? 5, cursor: options.cursor },
      },
      cache: "no-store",
    })
    .catch(() => ({ data: undefined }));
  return data ?? null;
}

/** "Show more" under an event's reviews. */
export async function moreEventReviews(
  language: string,
  organizer: string,
  event: string,
  cursor: string,
): Promise<EventReviewPage | null> {
  return loadEventReviews(language, organizer, event, { cursor, limit: 10 });
}

const body = (rating: number, text: string, language: string) => ({
  rating,
  body: text.trim() || undefined,
  language: language === "am" || language === "en" ? language : undefined,
});

/** Reviews an event the person was admitted to (one review per event). */
export async function writeEventReview(
  language: string,
  eventId: string,
  rating: number,
  text: string,
): Promise<EventReviewResult> {
  const api = await customerApi(language);
  if (!api) return { ok: false, signedOut: true };
  const { data, response } = await api.POST("/v1/me/events/{eventId}/review", {
    params: { path: { eventId } },
    body: body(rating, text, language),
  });
  if (!data) return failure(response.status, false);
  revalidatePath(`/${language}/account/reviews`);
  return { ok: true, review: data };
}

/** Changes the rating or the words of the person's own event review. */
export async function changeEventReview(
  language: string,
  reviewId: string,
  rating: number,
  text: string,
): Promise<EventReviewResult> {
  const api = await customerApi(language);
  if (!api) return { ok: false, signedOut: true };
  const { data, response } = await api.PUT("/v1/me/event-reviews/{reviewId}", {
    params: { path: { reviewId } },
    body: body(rating, text, language),
  });
  if (!data) return failure(response.status, true);
  revalidatePath(`/${language}/account/reviews`);
  return { ok: true, review: data };
}

/** Deletes the person's own event review (it can be written again within the window). */
export async function removeEventReview(
  language: string,
  reviewId: string,
): Promise<EventReviewResult> {
  const api = await customerApi(language);
  if (!api) return { ok: false, signedOut: true };
  const { response } = await api.DELETE("/v1/me/event-reviews/{reviewId}", {
    params: { path: { reviewId } },
  });
  if (!response.ok) return failure(response.status, true);
  revalidatePath(`/${language}/account/reviews`);
  return { ok: true };
}

export type ReportResult =
  { ok: true; already: boolean } | { ok: false; signedOut: boolean; own?: boolean };

/** A reader asks Beavent staff to look at a published review of an event (one report per person and review). */
export async function reportEventReview(
  language: string,
  organizer: string,
  event: string,
  reviewId: string,
  reason: string,
  note: string,
): Promise<ReportResult> {
  const api = await customerApi(language);
  if (!api) return { ok: false, signedOut: true };
  const { data, response } = await api.POST(
    "/v1/events/{organizerSlug}/{eventSlug}/reviews/{reviewId}/report",
    {
      params: { path: { organizerSlug: organizer, eventSlug: event, reviewId } },
      body: { reason, note: note.trim() || undefined },
    },
  );
  if (data) return { ok: true, already: data.status === "ALREADY_REPORTED" };
  return { ok: false, signedOut: response.status === 401, own: response.status === 422 };
}
