"use client";

import type { Schemas } from "@beavent/api-client";
import { defaultDisplayPreferences, formatDualDate } from "@beavent/calendar";
import { createTranslator, type Language } from "@beavent/i18n";
import { calendarLanguage } from "@beavent/venue";
import { useId, useState, useTransition } from "react";
import { PhoneSignIn } from "@/components/customer/PhoneSignIn";
import { inputClass, Notice, primaryClass, secondaryClass } from "@/components/events/ui";
import { StarRow } from "@/components/reviews/Stars";
import {
  moreEventReviews,
  reportEventReview,
  type EventReviewPage,
} from "@/lib/event-reviews-actions";

type Item = Schemas["EventReviewItem"];

/** The reasons the API takes (an open set: the API may add more, these are the ones offered). */
const REASONS = ["SPAM", "OFFENSIVE", "NOT_ABOUT_EVENT", "OTHER"] as const;
const NOTE_MAX = 500;

/**
 * The published reviews of an event: stars, who and which day they came, the words and the organizer's reply, a small
 * "Report" action under each (reasons and an optional note open in place; signed out, the sign-in is inline, DD10), and
 * "Show more" for the rest.
 */
export function EventReviewList({
  language,
  organizer,
  event,
  organizerName,
  initial,
  cursor: initialCursor,
  signedIn,
}: {
  language: Language;
  organizer: string;
  event: string;
  organizerName: string;
  initial: Item[];
  cursor?: string;
  signedIn: boolean;
}) {
  const t = createTranslator(language);
  const [items, setItems] = useState(initial);
  const [cursor, setCursor] = useState(initialCursor);
  const [failed, setFailed] = useState(false);
  const [reporting, setReporting] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const more = () =>
    start(async () => {
      if (!cursor) return;
      const page: EventReviewPage | null = await moreEventReviews(
        language,
        organizer,
        event,
        cursor,
      ).catch(() => null);
      if (!page) return setFailed(true);
      setFailed(false);
      setItems((all) => [...all, ...page.items]);
      setCursor(page.nextCursor);
    });

  const prefs = defaultDisplayPreferences(calendarLanguage(language));
  return (
    <>
      <ul className="border-t border-border">
        {items.map((review) => {
          let attended: string | null = null;
          if (review.attendedOn) {
            const [year, month, day] = review.attendedOn.split("-").map(Number) as [
              number,
              number,
              number,
            ];
            attended = t("eventReviews.attended", {
              date: formatDualDate({ year, month, day }, prefs, { year: true }).primary,
            });
          }
          return (
            <li key={review.id} className="flex flex-col gap-2 border-b border-border py-4">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <StarRow rating={review.rating} language={language} />
                <p className="bv-type-label text-fg">
                  {review.authorName ?? t("reviews.anonymous")}
                </p>
              </div>
              {attended ? <p className="bv-type-caption text-fg-muted">{attended}</p> : null}
              {review.body ? (
                <p className="bv-type-body max-w-prose whitespace-pre-line text-fg">
                  {review.body}
                </p>
              ) : null}
              {review.response ? (
                <div className="mt-1 flex max-w-prose flex-col gap-1 border-s-2 border-border-strong ps-3">
                  <p className="bv-type-label text-fg-muted">
                    {t("reviews.response", { business: organizerName })}
                  </p>
                  <p className="bv-type-body whitespace-pre-line text-fg">{review.response.body}</p>
                </div>
              ) : null}
              {reporting === review.id ? (
                <ReportForm
                  language={language}
                  organizer={organizer}
                  event={event}
                  reviewId={review.id}
                  signedIn={signedIn}
                  onClose={() => setReporting(null)}
                />
              ) : (
                <button
                  type="button"
                  aria-label={t("eventReviews.report.actionLabel")}
                  onClick={() => setReporting(review.id)}
                  className="bv-type-label -ms-1 inline-flex min-h-12 items-center self-start px-1 text-fg-muted underline underline-offset-4 hover:text-fg focus-visible:outline-2 focus-visible:outline-focus"
                >
                  {t("eventReviews.report.action")}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {failed ? (
        <p role="alert" className="bv-type-label text-danger">
          {t("eventReviews.list.error")}
        </p>
      ) : null}
      {cursor ? (
        <button
          type="button"
          onClick={more}
          disabled={pending}
          className={`${secondaryClass} self-start`}
        >
          {t("reviews.more")}
        </button>
      ) : null}
    </>
  );
}

/** Reporting one review: a reason, a note if wanted, then the answer (sent, reported before, your own, no connection). */
function ReportForm({
  language,
  organizer,
  event,
  reviewId,
  signedIn,
  onClose,
}: {
  language: Language;
  organizer: string;
  event: string;
  reviewId: string;
  signedIn: boolean;
  onClose: () => void;
}) {
  const t = createTranslator(language);
  const name = useId();
  const [reason, setReason] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [done, setDone] = useState<"sent" | "already" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needsSignIn, setNeedsSignIn] = useState(!signedIn);
  const [pending, start] = useTransition();

  const send = () => {
    if (!reason) return;
    setError(null);
    start(async () => {
      const r = await reportEventReview(language, organizer, event, reviewId, reason, note).catch(
        () => null,
      );
      if (!r) return setError(t("eventReviews.report.offline"));
      if (r.ok) return setDone(r.already ? "already" : "sent");
      if (r.signedOut) return setNeedsSignIn(true);
      setError(t(r.own ? "eventReviews.report.own" : "eventReviews.report.error"));
    });
  };

  return (
    <div
      role="group"
      aria-label={t("eventReviews.report.title")}
      className="flex max-w-prose flex-col gap-3 rounded-lg bg-surface px-4 py-4"
    >
      <p className="bv-type-body-strong text-fg">{t("eventReviews.report.title")}</p>
      {done ? (
        <Notice tone="success">
          {t(done === "sent" ? "eventReviews.report.sent" : "eventReviews.report.already")}
        </Notice>
      ) : needsSignIn ? (
        <>
          <p className="bv-type-body text-fg-muted">{t("eventReviews.report.signIn")}</p>
          <PhoneSignIn language={language} onSignedIn={() => setNeedsSignIn(false)} />
        </>
      ) : (
        <>
          <p className="bv-type-body text-fg-muted">{t("eventReviews.report.intro")}</p>
          <fieldset className="flex flex-col">
            <legend className="sr-only">{t("eventReviews.report.title")}</legend>
            {REASONS.map((r) => (
              <label key={r} className="flex min-h-12 cursor-pointer items-center gap-3">
                <input
                  type="radio"
                  name={name}
                  value={r}
                  checked={reason === r}
                  onChange={() => setReason(r)}
                  className="size-5 accent-primary"
                />
                <span className="bv-type-body text-fg">{t(`eventReviews.report.reason.${r}`)}</span>
              </label>
            ))}
          </fieldset>
          <label className="flex flex-col gap-1">
            <span className="bv-type-label text-fg">{t("eventReviews.report.note")}</span>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={NOTE_MAX}
              rows={3}
              className={`${inputClass} py-2`}
            />
          </label>
          {error ? (
            <p role="alert" className="bv-type-label text-danger">
              {error}
            </p>
          ) : null}
        </>
      )}
      <div className="flex flex-wrap gap-3">
        {!done && !needsSignIn ? (
          <button
            type="button"
            disabled={pending || !reason}
            onClick={send}
            className={primaryClass}
          >
            {t("eventReviews.report.send")}
          </button>
        ) : null}
        <button type="button" onClick={onClose} className={secondaryClass}>
          {t("eventReviews.report.close")}
        </button>
      </div>
    </div>
  );
}
