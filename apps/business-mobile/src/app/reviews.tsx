import type { Schemas } from "@beavent/api-client";
import {
  Banner,
  Button,
  Divider,
  EmptyState,
  RatingInline,
  Screen,
  ScopeTabs,
  SignInPanel,
  SkeletonRows,
  Text,
  useApp,
  useToast,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { ratingLabel, ratingNumber } from "@beavent/venue";
import { Stack } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";

import { ProblemState } from "@/components/problem-state";
import { ReplySheet } from "@/components/reviews/reply-sheet";
import { ReportSheet } from "@/components/reviews/report-sheet";
import { ReviewRow } from "@/components/reviews/review-row";
import { useWorkspace } from "@/hooks/use-workspace";

type Review = Schemas["BusinessReview"];
type Summary = Schemas["ReviewSummary"];
type Filter = "all" | "unanswered";
type State =
  | { kind: "loading" }
  | { kind: "ready"; summary: Summary; items: Review[]; next: string | null }
  | { kind: "forbidden" }
  | { kind: "error" }
  | { kind: "offline" };

const PAGE = 20;

/**
 * Reviews (the business's side of the reviews of its places): the rating, every review newest first with the business's
 * own reply, "Not answered" to find the ones still waiting, a reply that can be written, changed or taken back, and a
 * report to staff for a review that breaks the rules. Needs `reviews.respond`. The reviews of events have no screen yet.
 */
export default function ReviewsScreen() {
  const { api, t, language, signedIn } = useApp();
  const toast = useToast();
  const [attempt, setAttempt] = useState(0);
  const workspace = useWorkspace(attempt);
  const [filter, setFilter] = useState<Filter>("all");
  // The answer belongs to the filter it was asked for: another filter shows the skeleton, never the last list.
  const [loaded, setLoaded] = useState<{ filter: Filter; state: State } | null>(null);
  const state: State = loaded && loaded.filter === filter ? loaded.state : { kind: "loading" };
  const [more, setMore] = useState<"idle" | "busy" | "failed">("idle");
  const [replying, setReplying] = useState<Review | null>(null);
  const [reporting, setReporting] = useState<Review | null>(null);

  const orgId = workspace.state === "ready" ? workspace.orgId : null;
  useEffect(() => {
    if (!orgId) return;
    let cancelled = false;
    const done = (next: State) => {
      if (cancelled) return;
      setMore("idle");
      setLoaded({ filter, state: next });
    };
    api
      .GET("/v1/orgs/{orgId}/reviews", {
        params: { path: { orgId }, query: { unanswered: filter === "unanswered", limit: PAGE } },
      })
      .then(({ data, response }) =>
        done(
          data
            ? {
                kind: "ready",
                summary: data.summary,
                items: data.items,
                next: data.nextCursor ?? null,
              }
            : response.status === 403
              ? { kind: "forbidden" }
              : { kind: "error" },
        ),
      )
      .catch(() => done({ kind: "offline" }));
    return () => {
      cancelled = true;
    };
  }, [api, orgId, filter, attempt]);

  const showMore = () => {
    if (!orgId || state.kind !== "ready" || !state.next) return;
    setMore("busy");
    api
      .GET("/v1/orgs/{orgId}/reviews", {
        params: {
          path: { orgId },
          query: { unanswered: filter === "unanswered", cursor: state.next, limit: PAGE },
        },
      })
      .then(({ data }) => {
        if (!data) return setMore("failed");
        setMore("idle");
        setLoaded((l) => {
          if (!l || l.filter !== filter || l.state.kind !== "ready") return l;
          const have = new Set(l.state.items.map((i) => i.id));
          return {
            filter,
            state: {
              ...l.state,
              items: [...l.state.items, ...data.items.filter((n) => !have.has(n.id))],
              next: data.nextCursor ?? null,
            },
          };
        });
      })
      .catch(() => setMore("failed"));
  };

  // A review the API answered about (a reply, a report) replaces the one in the list; under "Not answered" an answered
  // review leaves the list.
  const replace = useCallback(
    (review: Review) =>
      setLoaded((l) => {
        if (!l || l.state.kind !== "ready") return l;
        const items = l.state.items.flatMap((i) =>
          i.id !== review.id ? [i] : l.filter === "unanswered" && review.response ? [] : [review],
        );
        return { ...l, state: { ...l.state, items } };
      }),
    [],
  );

  const title = <Stack.Screen options={{ title: t("portal.reviews.title") }} />;
  if (signedIn === false || workspace.state === "signed-out")
    return (
      <Screen edges={[]}>
        {title}
        <SignInPanel />
      </Screen>
    );
  if (workspace.state === "error")
    return (
      <Screen edges={[]}>
        {title}
        <ProblemState
          title={t("error.generic")}
          body={t("mobile.today.errorBody")}
          retryLabel={t("action.retry")}
          onRetry={() => setAttempt((n) => n + 1)}
        />
      </Screen>
    );
  if (workspace.state === "no-businesses")
    return (
      <Screen edges={[]}>
        {title}
        <EmptyState title={t("mobile.schedule.noBusinesses")} />
      </Screen>
    );

  return (
    <Screen edges={[]}>
      {title}
      <Text role="body" tone="muted">
        {t("portal.reviews.intro")}
      </Text>
      {workspace.state === "loading" || state.kind === "loading" ? (
        <SkeletonRows count={4} />
      ) : state.kind === "forbidden" ? (
        <Banner tone="info">{t("business-app-gaps2.reviews.forbidden")}</Banner>
      ) : state.kind === "error" || state.kind === "offline" ? (
        <ProblemState
          title={t("error.generic")}
          body={state.kind === "offline" ? t("error.offline") : t("mobile.today.errorBody")}
          retryLabel={t("action.retry")}
          onRetry={() => {
            setLoaded(null);
            setAttempt((n) => n + 1);
          }}
        />
      ) : (
        <View style={{ gap: space[3] }}>
          {state.summary.average !== undefined && state.summary.count > 0 ? (
            <RatingInline
              large
              value={ratingNumber(state.summary.average, language)}
              count={String(state.summary.count)}
              label={`${ratingLabel(state.summary.average, language, t)}, ${t("reviews.count", { count: state.summary.count })}`}
            />
          ) : null}
          <ScopeTabs
            label={t("portal.reviews.title")}
            value={filter}
            onChange={setFilter}
            tabs={[
              { value: "all", label: t("portal.reviews.all") },
              { value: "unanswered", label: t("portal.reviews.unanswered") },
            ]}
          />
          {state.items.length === 0 ? (
            <EmptyState
              icon="star"
              title={
                filter === "unanswered"
                  ? t("business-app-gaps2.reviews.unansweredEmpty")
                  : t("portal.reviews.empty")
              }
            />
          ) : (
            <View>
              {state.items.map((review, k) => (
                <View key={review.id}>
                  {k > 0 && <Divider inset={0} />}
                  <ReviewRow
                    review={review}
                    onReply={() => setReplying(review)}
                    onReport={() => setReporting(review)}
                  />
                </View>
              ))}
              <Divider inset={0} />
            </View>
          )}
          {state.next ? (
            <View style={{ gap: space[2], alignItems: "flex-start" }}>
              {more === "failed" ? (
                <Banner tone="danger">{t("portal.reviews.error")}</Banner>
              ) : null}
              <Button
                flush
                variant="tertiary"
                label={t("portal.reviews.more")}
                loading={more === "busy"}
                onPress={showMore}
              />
            </View>
          ) : null}
        </View>
      )}
      <ReplySheet
        orgId={orgId ?? ""}
        review={replying}
        onClose={() => setReplying(null)}
        onChanged={(review, what) => {
          replace(review);
          setReplying(null);
          toast.show(
            t(
              what === "posted"
                ? "business-app-gaps2.reviews.replyPosted"
                : "business-app-gaps2.reviews.replyRemoved",
            ),
          );
        }}
      />
      <ReportSheet
        orgId={orgId ?? ""}
        review={reporting}
        onClose={() => setReporting(null)}
        onReported={(review) => {
          replace(review);
          setReporting(null);
          toast.show(t("portal.reviews.reported"));
        }}
      />
    </Screen>
  );
}
