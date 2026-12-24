import { Button, Text, useApp } from "@beavent/native";
import { space } from "@beavent/ui";
import { useState } from "react";
import { View } from "react-native";

import { EVENT_REVIEW_WINDOW_DAYS, EventReviewForm, type MyEventReview } from "./event-review-form";
import { StarRow } from "./star-row";

/**
 * A review the person wrote of an event: stars, words, the organizer's reply, and Edit and Delete while it shows (a review
 * Beavent took down says so and cannot be changed). Delete asks again in place, so it works on every platform. Calls
 * `onChanged` after a save or a delete so the caller asks the list again.
 *
 * Props: `review` (a `MyEventReview`), `organizerName` (for "Reply from …"; falls back to the event title),
 * `onChanged(kind)` (`"saved"` or `"deleted"`).
 */
export function MyEventReviewView({
  review,
  organizerName,
  onChanged,
}: {
  review: MyEventReview;
  organizerName?: string;
  onChanged: (kind: "saved" | "deleted") => void;
}) {
  const { api, t } = useApp();
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const remove = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const { response } = await api.DELETE("/v1/me/event-reviews/{reviewId}", {
        params: { path: { reviewId: review.id } },
      });
      if (response.ok) onChanged("deleted");
      else setMessage(t("reviews.rate.error"));
    } catch {
      setMessage(t("eventReviews.error.offline"));
    } finally {
      setBusy(false);
    }
  };

  if (editing)
    return (
      <EventReviewForm
        review={review}
        onSaved={() => {
          setEditing(false);
          onChanged("saved");
        }}
        onCancel={() => setEditing(false)}
      />
    );

  return (
    <View style={{ gap: space[2] }}>
      <StarRow rating={review.rating} />
      {review.body ? <Text>{review.body}</Text> : null}
      {review.response ? (
        <View style={{ gap: space[1], paddingStart: space[3] }}>
          <Text role="label" tone="muted">
            {t("reviews.response", { business: organizerName ?? review.title ?? "" })}
          </Text>
          <Text>{review.response.body}</Text>
        </View>
      ) : null}
      {review.status !== "PUBLISHED" ? (
        <Text role="label" tone="muted">
          {t("reviews.hidden")}
        </Text>
      ) : confirming ? (
        <View style={{ gap: space[2] }}>
          <Text role="label">
            {t("eventReviews.delete.confirm", { days: EVENT_REVIEW_WINDOW_DAYS })}
          </Text>
          <View style={{ flexDirection: "row", gap: space[2] }}>
            <Button
              flush
              variant="destructiveTertiary"
              size="sm"
              label={t("reviews.rate.delete")}
              loading={busy}
              onPress={() => void remove()}
            />
            <Button
              variant="tertiary"
              size="sm"
              label={t("reviews.rate.cancel")}
              onPress={() => setConfirming(false)}
            />
          </View>
        </View>
      ) : (
        <View style={{ flexDirection: "row", gap: space[2] }}>
          <Button
            flush
            variant="tertiary"
            size="sm"
            label={t("reviews.rate.edit")}
            onPress={() => setEditing(true)}
          />
          <Button
            variant="destructiveTertiary"
            size="sm"
            label={t("reviews.rate.delete")}
            onPress={() => setConfirming(true)}
          />
        </View>
      )}
      {message ? (
        <Text role="label" tone="danger" accessibilityLiveRegion="polite">
          {message}
        </Text>
      ) : null}
    </View>
  );
}
