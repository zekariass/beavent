"use client";

import { useId, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { Language } from "@beavent/i18n";
import { STARS } from "@beavent/venue";
import { StarIcon } from "@/components/reviews/Stars";
import { changeEventReview, writeEventReview } from "@/lib/event-reviews-actions";
import { reviewVendorBooking } from "@/lib/vendors/actions";
import { changeReview, writeReview } from "@/lib/reviews-actions";
import { translator } from "@/lib/i18n";

/**
 * Rating and words for a visit: five stars as a radio group (each a 48 px target, one tab stop), a free comment, and
 * one primary action. Writes a new review for `appointmentId` (a visit) or `eventId` (an event the person was admitted
 * to), or changes the review `reviewId` (of an event when `eventId` or `kind="event"` is given).
 */
export function ReviewForm({
  language,
  appointmentId,
  eventId,
  vendorBookingId,
  kind = vendorBookingId ? "vendor" : eventId ? "event" : "visit",
  reviewId,
  initialRating = 0,
  initialBody = "",
  onDone,
  primary = false,
}: {
  language: Language;
  appointmentId?: string;
  eventId?: string;
  /** An event-service booking whose event day has passed (reviews the vendor). */
  vendorBookingId?: string;
  kind?: "visit" | "event" | "vendor";
  reviewId?: string;
  initialRating?: number;
  initialBody?: string;
  onDone?: () => void;
  /** Takes the gradient: only where writing the review is the screen's one main action (never in a list). */
  primary?: boolean;
}) {
  const t = translator(language);
  const router = useRouter();
  const name = useId();
  const [rating, setRating] = useState(initialRating);
  const [body, setBody] = useState(initialBody);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const submit = () => {
    if (rating < 1) return setMessage(t("reviews.rate.pickStars"));
    setMessage(null);
    start(async () => {
      if (kind === "vendor") {
        const sent = await reviewVendorBooking(language, vendorBookingId ?? "", rating, body);
        if (sent.ok) {
          onDone?.();
          router.refresh();
        } else setMessage(t("eventServices.booking.review.error"));
        return;
      }
      const result =
        kind === "event"
          ? reviewId
            ? await changeEventReview(language, reviewId, rating, body)
            : await writeEventReview(language, eventId ?? "", rating, body)
          : reviewId
            ? await changeReview(language, reviewId, rating, body)
            : await writeReview(language, appointmentId ?? "", rating, body);
      if (result.ok) {
        onDone?.();
        router.refresh();
      } else if (kind === "event") {
        const failed = result as { late?: boolean; exists?: boolean; hidden?: boolean };
        setMessage(
          failed.late
            ? t("eventReviews.error.notAllowed", { days: 90 })
            : failed.exists
              ? t("eventReviews.error.exists")
              : failed.hidden
                ? t("reviews.hidden")
                : t("reviews.rate.error"),
        );
      } else {
        setMessage(result.late ? t("reviews.rate.late") : t("reviews.rate.error"));
      }
    });
  };

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <fieldset className="flex flex-col gap-1">
        <legend className="bv-type-label text-fg">
          {t(kind === "event" ? "eventReviews.rate.title" : "reviews.rate.title")}
        </legend>
        <div className="-ms-2 flex">
          {STARS.map((n) => (
            <label
              key={n}
              className="inline-flex size-12 cursor-pointer items-center justify-center rounded-lg text-fg has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-focus"
            >
              <input
                type="radio"
                name={name}
                value={n}
                checked={rating === n}
                onChange={() => setRating(n)}
                className="sr-only"
                aria-label={t("reviews.stars", { count: n })}
              />
              <StarIcon filled={n <= rating} className="size-7" />
            </label>
          ))}
        </div>
      </fieldset>
      <label className="flex max-w-prose flex-col gap-1">
        <span className="bv-type-label text-fg">{t("reviews.rate.comment")}</span>
        <textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          maxLength={1000}
          rows={4}
          className="bv-type-body rounded-md border border-border-strong bg-surface-raised px-3 py-2 text-fg focus-visible:outline-2 focus-visible:outline-focus"
        />
        {kind === "event" ? (
          <span className="bv-type-caption text-fg-muted">
            {t("eventReviews.rate.left", { count: 1000 - body.length })}
          </span>
        ) : null}
      </label>
      {message ? (
        <p role="alert" className="bv-type-label text-danger">
          {message}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <button
          type="submit"
          disabled={pending}
          className={`bv-type-button inline-flex min-h-12 items-center rounded-md px-5 focus-visible:outline-2 focus-visible:outline-focus disabled:opacity-50 ${
            primary
              ? "bg-brand-gradient text-on-gradient hover:brightness-110"
              : "border border-border-strong bg-surface-raised text-fg hover:bg-surface"
          }`}
        >
          {reviewId ? t("reviews.rate.save") : t("reviews.rate.send")}
        </button>
        {reviewId && onDone ? (
          <button
            type="button"
            onClick={onDone}
            className="bv-type-button inline-flex min-h-12 items-center rounded-md border border-border-strong bg-surface-raised px-5 text-fg hover:bg-surface focus-visible:outline-2 focus-visible:outline-focus"
          >
            {t("reviews.rate.cancel")}
          </button>
        ) : null}
      </div>
    </form>
  );
}
