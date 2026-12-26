"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type { Language } from "@beavent/i18n";
import { ReviewForm } from "@/components/reviews/ReviewForm";
import { StarRow } from "@/components/reviews/Stars";
import { quietDangerClass, secondaryClass } from "@/components/events/ui";
import { removeEventReview, type MyEventReview } from "@/lib/event-reviews-actions";
import { translator } from "@/lib/i18n";

/** A review the person wrote of an event: the words, the organizer's reply, and Edit and Delete while it shows. */
export function MyEventReviewRow({
  review,
  language,
}: {
  review: MyEventReview;
  language: Language;
}) {
  const t = translator(language);
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const hidden = review.status !== "PUBLISHED";

  const remove = () =>
    start(async () => {
      const r = await removeEventReview(language, review.id);
      if (r.ok) router.refresh();
      else setMessage(t("reviews.rate.error"));
    });
  const button =
    "bv-type-label inline-flex min-h-12 items-center text-primary hover:text-primary-pressed focus-visible:outline-2 focus-visible:outline-focus disabled:opacity-50";

  return (
    <li id={`review-${review.id}`} className="flex flex-col gap-2 border-b border-border py-4">
      <Link
        href={`/${language}/e/${review.businessSlug}/${review.eventSlug}`}
        className="bv-type-body self-start font-semibold text-fg hover:text-primary focus-visible:outline-2 focus-visible:outline-focus"
      >
        {review.title ?? review.eventSlug}
      </Link>
      {editing ? (
        <ReviewForm
          language={language}
          kind="event"
          reviewId={review.id}
          initialRating={review.rating}
          initialBody={review.body ?? ""}
          onDone={() => setEditing(false)}
        />
      ) : (
        <>
          <StarRow rating={review.rating} language={language} />
          {review.body ? (
            <p className="bv-type-body max-w-prose whitespace-pre-line text-fg">{review.body}</p>
          ) : null}
          {review.response ? (
            <div className="flex max-w-prose flex-col gap-1 border-s-2 border-border-strong ps-3">
              <p className="bv-type-label text-fg-muted">
                {t("reviews.response", { business: review.title ?? "" })}
              </p>
              <p className="bv-type-body whitespace-pre-line text-fg">{review.response.body}</p>
            </div>
          ) : null}
          {hidden ? (
            <p className="bv-type-label text-fg-muted">{t("reviews.hidden")}</p>
          ) : confirming ? (
            <div
              role="group"
              aria-label={t("reviews.rate.delete")}
              className="flex max-w-prose flex-col gap-3 rounded-lg bg-surface px-4 py-4"
            >
              <p className="bv-type-body text-fg">
                {t("eventReviews.delete.confirm", { days: 90 })}
              </p>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  disabled={pending}
                  onClick={remove}
                  className={quietDangerClass}
                >
                  {t("reviews.rate.delete")}
                </button>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => setConfirming(false)}
                  className={secondaryClass}
                >
                  {t("reviews.rate.cancel")}
                </button>
              </div>
            </div>
          ) : (
            <div className="-ms-1 flex flex-wrap gap-4">
              <button type="button" className={button} onClick={() => setEditing(true)}>
                {t("reviews.rate.edit")}
              </button>
              <button type="button" className={button} onClick={() => setConfirming(true)}>
                {t("reviews.rate.delete")}
              </button>
            </div>
          )}
          {message ? (
            <p role="alert" className="bv-type-label text-danger">
              {message}
            </p>
          ) : null}
        </>
      )}
    </li>
  );
}
