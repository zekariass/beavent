import type { Schemas } from "@beavent/api-client";
import { defaultDisplayPreferences, formatDualDate } from "@beavent/calendar";
import { Button, Divider, Skeleton, Text, useApp } from "@beavent/native";
import { radius, space } from "@beavent/ui";
import { calendarLanguage, ratingLabel, ratingNumber, STARS } from "@beavent/venue";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { ReportReviewSheet } from "./report-review-sheet";
import { StarRow } from "./star-row";

type Summary = Schemas["ReviewSummary"];
type EventReview = Schemas["EventReviewItem"];
type Page = Schemas["PublicEventReviewPage"];

/**
 * The average, the count and how many people gave 1 to 5 stars (`summary.distribution` is in that order, as the API
 * sends it). Nothing stands in for an average that does not exist yet: with no reviews it says so. The bars are
 * decoration; the whole block reads as "Rated 4.5 out of 5, 12 reviews".
 *
 * Props: `summary` (`ReviewSummary` of any review list).
 */
export function RatingSummary({ summary }: { summary: Summary }) {
  const { t, language, colors } = useApp();
  if (summary.average === undefined || summary.count === 0)
    return (
      <View style={{ gap: space[1] }}>
        <Text>{t("reviews.none")}</Text>
        <Text role="label" tone="muted">
          {t("eventReviews.list.noneHint")}
        </Text>
      </View>
    );
  const most = Math.max(1, ...summary.distribution);
  return (
    <View style={{ gap: space[3] }}>
      <View
        accessible
        accessibilityLabel={`${ratingLabel(summary.average, language, t)}, ${t("reviews.count", { count: summary.count })}`}
        style={{ flexDirection: "row", alignItems: "baseline", gap: space[3] }}
      >
        <Text role="title1">{ratingNumber(summary.average, language)}</Text>
        <Text role="label" tone="muted">
          {t("reviews.count", { count: summary.count })}
        </Text>
      </View>
      {summary.distribution.length === STARS.length ? (
        <View style={{ gap: space[1] }} importantForAccessibility="no-hide-descendants">
          {[...STARS].reverse().map((n) => {
            const count = summary.distribution[n - 1] ?? 0;
            return (
              <View key={n} style={{ flexDirection: "row", alignItems: "center", gap: space[3] }}>
                <Text role="label" tone="muted" numeric style={{ width: space[4] }}>
                  {n}
                </Text>
                <View
                  style={{
                    flex: 1,
                    height: space[2],
                    borderRadius: radius.full,
                    backgroundColor: colors.border,
                    overflow: "hidden",
                  }}
                >
                  <View
                    style={{
                      width: `${Math.round((count / most) * 100)}%`,
                      height: space[2],
                      backgroundColor: colors.primary,
                    }}
                  />
                </View>
                <Text role="label" tone="muted" numeric style={{ minWidth: space[8] }}>
                  {count}
                </Text>
              </View>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

/** One published review of an event: stars, who and which day they came, the words and the organizer's reply, and with `onReport` a small Report action. */
export function EventReviewItem({
  review,
  organizerName,
  onReport,
}: {
  review: EventReview;
  organizerName: string;
  /** Shows a small "Report" action under the review; the list opens the report sheet for this review. */
  onReport?: (review: EventReview) => void;
}) {
  const { t, language } = useApp();
  let attended: string | null = null;
  if (review.attendedOn) {
    const [year, month, day] = review.attendedOn.split("-").map(Number) as [number, number, number];
    const date = formatDualDate(
      { year, month, day },
      defaultDisplayPreferences(calendarLanguage(language)),
      { year: true },
    );
    attended = t("eventReviews.attended", { date: date.primary });
  }
  return (
    <View>
      <View style={{ gap: space[2], paddingVertical: space[4] }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: space[3] }}>
          <StarRow rating={review.rating} />
          <Text role="label">{review.authorName ?? t("reviews.anonymous")}</Text>
        </View>
        {attended ? (
          <Text role="caption" tone="muted">
            {attended}
          </Text>
        ) : null}
        {review.body ? <Text>{review.body}</Text> : null}
        {review.response ? (
          <View style={{ gap: space[1], paddingStart: space[3] }}>
            <Text role="label" tone="muted">
              {t("reviews.response", { business: organizerName })}
            </Text>
            <Text>{review.response.body}</Text>
          </View>
        ) : null}
        {onReport ? (
          <Button
            variant="tertiary"
            size="sm"
            label={t("eventReviews.report.action")}
            accessibilityLabel={t("eventReviews.report.actionLabel")}
            onPress={() => onReport(review)}
          />
        ) : null}
      </View>
      <Divider inset={0} />
    </View>
  );
}

/**
 * The reviews of a public event, for the event page to embed: heading, `RatingSummary` (average, count, star spread),
 * the newest reviews (`GET /v1/public/events/{organizerSlug}/{eventSlug}/reviews`) with "Show more", and the organizer's
 * reply under each review. Has its own loading skeleton and empty text; if the list cannot be loaded it shows a short
 * message with Retry rather than disappearing. Each review has a small tertiary "Report" action that opens `ReportReviewSheet`
 * (reasons, optional note; sign-in inline when signed out).
 *
 * Props:
 * - `organizerSlug`, `eventSlug`: the event's path, as in `/e/{organizerSlug}/{eventSlug}`.
 * - `organizerName`: shown in "Reply from …" (the event page knows it).
 * - `pageSize` (default 5): how many reviews the first request asks for (later pages ask for 10).
 * - `onLoaded(summary)`: told the summary once it is known (the page can show the rating near its title).
 * - `showTitle` (default true): set false when the page draws its own section heading.
 */
export function EventReviewsList({
  organizerSlug,
  eventSlug,
  organizerName,
  pageSize = 5,
  onLoaded,
  showTitle = true,
}: {
  organizerSlug: string;
  eventSlug: string;
  organizerName: string;
  pageSize?: number;
  onLoaded?: (summary: Summary) => void;
  showTitle?: boolean;
}) {
  const { api, t } = useApp();
  const [page, setPage] = useState<Page | null | "error">(null);
  const [more, setMore] = useState(false);
  const [round, setRound] = useState(0);
  const [reporting, setReporting] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void round; // Retry asks again
    api
      .GET("/v1/public/events/{organizerSlug}/{eventSlug}/reviews", {
        params: { path: { organizerSlug, eventSlug }, query: { limit: pageSize } },
      })
      .then(({ data }) => {
        if (cancelled) return;
        setPage(data ?? "error");
        if (data) onLoaded?.(data.summary);
      })
      .catch(() => !cancelled && setPage("error"));
    return () => {
      cancelled = true;
    };
    // `onLoaded` is the page's own setter; the request depends on the event only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, organizerSlug, eventSlug, pageSize, round]);

  const showMore = async () => {
    if (page === null || page === "error" || !page.nextCursor) return;
    setMore(true);
    try {
      const { data } = await api.GET("/v1/public/events/{organizerSlug}/{eventSlug}/reviews", {
        params: {
          path: { organizerSlug, eventSlug },
          query: { limit: 10, cursor: page.nextCursor },
        },
      });
      if (data) setPage({ ...data, items: [...page.items, ...data.items] });
    } finally {
      setMore(false);
    }
  };

  return (
    <View style={{ gap: space[3] }}>
      {showTitle ? (
        <Text role="title2" accessibilityRole="header">
          {t("reviews.title")}
        </Text>
      ) : null}
      {page === null ? (
        <Skeleton height={64} />
      ) : page === "error" ? (
        <View style={{ gap: space[3], alignItems: "flex-start" }}>
          <Text tone="muted">{t("eventReviews.list.error")}</Text>
          <Button
            variant="secondary"
            label={t("action.retry")}
            onPress={() => {
              setPage(null);
              setRound((n) => n + 1);
            }}
          />
        </View>
      ) : (
        <>
          <RatingSummary summary={page.summary} />
          {page.items.length > 0 ? (
            <View>
              {page.items.map((review) => (
                <EventReviewItem
                  key={review.id}
                  review={review}
                  organizerName={organizerName}
                  onReport={(r) => setReporting(r.id)}
                />
              ))}
            </View>
          ) : null}
          {page.nextCursor ? (
            <View style={{ flexDirection: "row" }}>
              <Button
                label={t("reviews.more")}
                variant="secondary"
                loading={more}
                onPress={showMore}
              />
            </View>
          ) : null}
        </>
      )}
      <ReportReviewSheet
        visible={reporting !== null}
        onClose={() => setReporting(null)}
        organizerSlug={organizerSlug}
        eventSlug={eventSlug}
        reviewId={reporting}
      />
    </View>
  );
}
