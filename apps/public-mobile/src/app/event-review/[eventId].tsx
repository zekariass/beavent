import type { Schemas } from "@beavent/api-client";
import { defaultDisplayPreferences, formatDualDate } from "@beavent/calendar";
import { Banner, EmptyState, Screen, SkeletonRows, Text, useApp } from "@beavent/native";
import { space } from "@beavent/ui";
import { calendarLanguage } from "@beavent/venue";
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";

import { EVENT_REVIEW_WINDOW_DAYS, EventReviewForm } from "@/components/reviews/event-review-form";
import { MyEventReviewView } from "@/components/reviews/my-event-review";
import { useMyEventReviews } from "@/hooks/use-my-event-reviews";
import { outcome } from "@/wallet/api.ts";

type Why = "notYet" | "notAdmitted" | "noTicket";
type Ticket = Schemas["Ticket"];

/**
 * Review an event (E-18), over the tab bar (DD3). `eventId` is the event, not the order: the API keeps one review per person
 * and event. Opened from the ticket pass and the Bookings ticket rows (`ReviewPrompt`). Asks the server where the person
 * stands (`GET /v1/me/event-reviews`), so it is right even when the ticket saved on the phone is out of date:
 * waiting for a review -> the form; already written -> the review with Edit and Delete; neither -> why it cannot be
 * reviewed (from the tickets' `review.state`). Rules shown: only people admitted at the door, one review per event, within
 * 90 days after the date ended, editable and deletable while it shows.
 */
export default function EventReviewScreen() {
  const { eventId } = useLocalSearchParams<{ eventId: string }>();
  const { t, language, api, signedIn } = useApp();
  const router = useRouter();
  const { state, refresh } = useMyEventReviews();
  const [thanks, setThanks] = useState(false);
  const [why, setWhy] = useState<Why | null | "error" | "offline">(null);

  const data = state.kind === "ready" ? state.data : null;
  const review = data?.reviews.find((r) => r.eventId === eventId);
  const pending = data?.pending.find((p) => p.eventId === eventId);
  const neither = data !== null && !review && !pending;

  // Neither waiting nor written: the person's tickets say why (the API has no separate reason field).
  useFocusEffect(
    useCallback(() => {
      if (!neither) return;
      let cancelled = false;
      void outcome(() => api.GET("/v1/me/tickets")).then((r) => {
        if (cancelled) return;
        if (!r.ok) return setWhy(r.kind === "offline" ? "offline" : "error");
        const mine = r.value.items.filter((x: Ticket) => x.event.eventId === eventId);
        const states = mine.map((x) => x.review?.state);
        setWhy(
          mine.length === 0 ? "noTicket" : states.includes("NOT_YET") ? "notYet" : "notAdmitted",
        );
      });
      return () => {
        cancelled = true;
      };
    }, [api, eventId, neither]),
  );

  const header = <Stack.Screen options={{ title: t("eventReviews.page.title") }} />;
  const leave = () => (router.canGoBack() ? router.back() : router.replace("/bookings"));
  const prefs = defaultDisplayPreferences(calendarLanguage(language));

  if (!signedIn)
    return (
      <Screen edges={[]}>
        {header}
        <EmptyState
          title={t("eventReviews.page.title")}
          body={t("eventReviews.signedOut")}
          action={{
            label: t("nav.signIn"),
            variant: "primary",
            onPress: () => router.push("/sign-in"),
          }}
        />
      </Screen>
    );
  if (state.kind === "loading")
    return (
      <Screen edges={[]}>
        {header}
        <SkeletonRows count={4} />
      </Screen>
    );
  if (state.kind === "offline" || state.kind === "error")
    return (
      <Screen edges={[]}>
        {header}
        <EmptyState
          title={t(
            state.kind === "offline" ? "eventReviews.offline.title" : "eventReviews.error.title",
          )}
          body={t(
            state.kind === "offline" ? "eventReviews.offline.body" : "eventReviews.error.body",
          )}
          action={{ label: t("action.retry"), onPress: refresh }}
        />
      </Screen>
    );

  const rules = (
    <View style={{ gap: space[1] }}>
      <Text role="label">{t("eventReviews.rules.title")}</Text>
      <Text role="caption" tone="muted">
        {t("eventReviews.rules.body", { days: EVENT_REVIEW_WINDOW_DAYS })}
      </Text>
    </View>
  );

  if (review)
    return (
      <Screen edges={[]}>
        {header}
        <View style={{ gap: space[2] }}>
          <Text role="title1" accessibilityRole="header">
            {review.title ?? t("eventReviews.page.title")}
          </Text>
          <Text role="label" tone="muted">
            {t("eventReviews.done.title")}
          </Text>
        </View>
        {thanks ? <Banner tone="success">{t("reviews.rate.thanks")}</Banner> : null}
        <MyEventReviewView
          review={review}
          onChanged={(kind) => {
            setThanks(kind === "saved");
            refresh();
          }}
        />
        {rules}
      </Screen>
    );

  if (pending)
    return (
      <Screen edges={[]}>
        {header}
        <View style={{ gap: space[2] }}>
          <Text role="title1" accessibilityRole="header">
            {pending.title ?? t("eventReviews.page.title")}
          </Text>
          <Text role="label" tone="muted">
            {t("reviews.pending.until", {
              date: formatDualDate(pending.canReviewUntil, prefs, { year: false }).primary,
            })}
          </Text>
        </View>
        <EventReviewForm
          eventId={pending.eventId}
          onSaved={() => {
            setThanks(true);
            refresh();
          }}
        />
        {rules}
      </Screen>
    );

  // Not waiting and not written.
  if (why === null)
    return (
      <Screen edges={[]}>
        {header}
        <SkeletonRows count={3} />
      </Screen>
    );
  if (why === "error" || why === "offline")
    return (
      <Screen edges={[]}>
        {header}
        <EmptyState
          title={t(why === "offline" ? "eventReviews.offline.title" : "eventReviews.error.title")}
          body={t(why === "offline" ? "eventReviews.offline.body" : "eventReviews.error.body")}
          action={{
            label: t("action.retry"),
            onPress: () => {
              setWhy(null);
              refresh();
            },
          }}
        />
      </Screen>
    );
  return (
    <Screen edges={[]}>
      {header}
      <EmptyState
        title={t(`eventReviews.no.${why}.title`)}
        body={t(`eventReviews.no.${why}.body`, { days: EVENT_REVIEW_WINDOW_DAYS })}
        action={{ label: t("events.ticket.back"), onPress: leave }}
      />
      {/* The other two bodies already state the rule; only "after the event" leaves out the 90 days. */}
      {why === "notYet" ? rules : null}
    </Screen>
  );
}
