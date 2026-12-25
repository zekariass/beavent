import { Button, RatingInline, Text, useApp } from "@beavent/native";
import { space } from "@beavent/ui";
import {
  attendedDates,
  ratingNumber,
  reviewedService,
  visitedText,
  type BusinessReview,
  type OrganizerEventReview,
} from "@beavent/venue";
import { View } from "react-native";

/** A review of one of the business's places, or of one of its events: the row tells them apart by the event it names. */
export type Review = BusinessReview | OrganizerEventReview;

/**
 * One review of the business's places or events: who wrote it and how many stars, where and when and what was done (or
 * which event and the day they went, in both calendars), the words, the business's own reply, and what can be done
 * (reply or change the reply, report). A review staff took down shows only that; one already reported says so instead of
 * offering the report again.
 */
export function ReviewRow({
  review,
  onReply,
  onReport,
}: {
  review: Review;
  onReply: () => void;
  onReport: () => void;
}) {
  const { t, language } = useApp();
  const hidden = review.status !== "PUBLISHED";
  return (
    <View style={{ gap: space[2], paddingVertical: space[4] }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space[3] }}>
        <View style={{ flex: 1 }}>
          <Text role="bodyStrong">{review.authorName ?? t("reviews.anonymous")}</Text>
        </View>
        <RatingInline
          value={ratingNumber(review.rating, language)}
          label={t("reviews.stars", { count: review.rating })}
        />
      </View>
      {"eventId" in review ? (
        <EventLine review={review} />
      ) : (
        <Text role="caption" tone="muted">
          {[
            review.placeName,
            visitedText(review.visitedOn, language, t),
            reviewedService(review, language, t),
          ]
            .filter(Boolean)
            .join(" · ")}
        </Text>
      )}
      {review.body ? <Text>{review.body}</Text> : null}
      {review.response ? (
        <View style={{ gap: space[1], paddingStart: space[3] }}>
          <Text role="label" tone="muted">
            {t("portal.reviews.yourReply")}
          </Text>
          <Text>{review.response.body}</Text>
        </View>
      ) : null}
      {hidden ? (
        <Text role="label" tone="muted">
          {t("portal.reviews.hiddenByStaff")}
        </Text>
      ) : (
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            alignItems: "center",
            columnGap: space[4],
          }}
        >
          <Button
            flush
            variant="tertiary"
            label={review.response ? t("portal.reviews.replyEdit") : t("portal.reviews.reply")}
            onPress={onReply}
          />
          {review.reported ? (
            <Text role="label" tone="muted">
              {t("portal.reviews.reported")}
            </Text>
          ) : (
            <Button variant="tertiary" label={t("portal.reviews.report")} onPress={onReport} />
          )}
        </View>
      )}
    </View>
  );
}

/** Which event, and the day the author went in both calendars (DD7): the second calendar is the muted line under. */
function EventLine({ review }: { review: OrganizerEventReview }) {
  const { t, language } = useApp();
  const went = review.attendedOn ? attendedDates(review.attendedOn, language) : null;
  return (
    <View
      accessible
      accessibilityLabel={[
        review.eventTitle ?? t("evrev.untitled"),
        went ? t("eventReviews.attended", { date: went.primary }) : null,
        went?.secondary,
      ]
        .filter(Boolean)
        .join(", ")}
      style={{ gap: space[1] }}
    >
      <Text role="caption" tone="muted">
        {review.eventTitle ?? t("evrev.untitled")}
      </Text>
      {went ? (
        <Text role="caption" tone="muted" numeric>
          {t("eventReviews.attended", { date: went.primary })} · {went.secondary}
        </Text>
      ) : null}
    </View>
  );
}
