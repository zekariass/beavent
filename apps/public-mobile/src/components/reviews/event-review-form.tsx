import type { Schemas } from "@beavent/api-client";
import { Button, Text, TextField, useApp } from "@beavent/native";
import { space } from "@beavent/ui";
import { useState } from "react";
import { View } from "react-native";

import { StarInput } from "./star-input";

export type MyEventReview = Schemas["MyEventReview"];

/** The API's limit for the words of a review (`EventReviews.MAX_BODY`). */
export const EVENT_REVIEW_MAX_BODY = 1000;
/** How long after a date ended an attended event can be reviewed (`EventReviews.WINDOW_DAYS`). */
export const EVENT_REVIEW_WINDOW_DAYS = 90;

/**
 * Rating and words for an event the person was admitted to: writes a new review of `eventId`, or changes `review`.
 * One primary action; the message under it says what went wrong (not allowed now, already written, taken down, no
 * connection). `onSaved` gets the saved review.
 */
export function EventReviewForm({
  eventId,
  review,
  onSaved,
  onCancel,
}: {
  eventId?: string;
  review?: MyEventReview;
  onSaved: (review: MyEventReview) => void;
  onCancel?: () => void;
}) {
  const { api, t, language } = useApp();
  const [rating, setRating] = useState(review?.rating ?? 0);
  const [body, setBody] = useState(review?.body ?? "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const submit = async () => {
    if (rating < 1) return setMessage(t("reviews.rate.pickStars"));
    setMessage(null);
    setBusy(true);
    try {
      const input = {
        rating,
        body: body.trim() || undefined,
        language: language === "am" || language === "en" ? language : undefined,
      };
      const { data, response } = review
        ? await api.PUT("/v1/me/event-reviews/{reviewId}", {
            params: { path: { reviewId: review.id } },
            body: input,
          })
        : await api.POST("/v1/me/events/{eventId}/review", {
            params: { path: { eventId: eventId ?? "" } },
            body: input,
          });
      if (data) return onSaved(data);
      setMessage(
        response.status === 409
          ? t(review ? "reviews.hidden" : "eventReviews.error.exists")
          : response.status === 422
            ? t("eventReviews.error.notAllowed", { days: EVENT_REVIEW_WINDOW_DAYS })
            : t("reviews.rate.error"),
      );
    } catch {
      setMessage(t("eventReviews.error.offline"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={{ gap: space[3] }}>
      <Text role="label">{t("eventReviews.rate.title")}</Text>
      <View style={{ marginStart: -space[3] }}>
        <StarInput value={rating} onChange={setRating} />
      </View>
      <TextField
        label={t("reviews.rate.comment")}
        helper={t("eventReviews.rate.left", { count: EVENT_REVIEW_MAX_BODY - body.length })}
        value={body}
        onChangeText={setBody}
        multiline
        maxLength={EVENT_REVIEW_MAX_BODY}
      />
      {message ? (
        <Text role="label" tone="danger" accessibilityLiveRegion="polite">
          {message}
        </Text>
      ) : null}
      <View style={{ flexDirection: "row", gap: space[3] }}>
        <Button
          label={review ? t("reviews.rate.save") : t("reviews.rate.send")}
          loading={busy}
          onPress={submit}
        />
        {onCancel ? (
          <Button label={t("reviews.rate.cancel")} variant="secondary" onPress={onCancel} />
        ) : null}
      </View>
    </View>
  );
}
