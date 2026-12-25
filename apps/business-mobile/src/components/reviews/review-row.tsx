import type { Schemas } from "@beavent/api-client";
import { Button, RatingInline, Text, useApp } from "@beavent/native";
import { space } from "@beavent/ui";
import { ratingNumber, reviewedService, visitedText } from "@beavent/venue";
import { View } from "react-native";

type Review = Schemas["BusinessReview"];

/**
 * One review of the business's places: who wrote it and how many stars, where and when and what was done, the words, the
 * business's own reply, and what can be done (reply or change the reply, report). A review staff took down shows only
 * that; one already reported says so instead of offering the report again.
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
  const service = reviewedService(review, language, t);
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
      <Text role="caption" tone="muted">
        {[review.placeName, visitedText(review.visitedOn, language, t), service]
          .filter(Boolean)
          .join(" · ")}
      </Text>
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
