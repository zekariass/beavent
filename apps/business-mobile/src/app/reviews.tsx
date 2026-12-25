import {
  Banner,
  Button,
  Chip,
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
import {
  ratingLabel,
  ratingNumber,
  reviewScopeOf,
  reviewScopes,
  type ReviewScope,
  type ReviewSummary,
} from "@beavent/venue";
import { Stack, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { View } from "react-native";

import { useAccess } from "@/access/provider";
import { ProblemState } from "@/components/problem-state";
import { EventPickerSheet, type EventChoice } from "@/components/reviews/event-picker-sheet";
import { ReplySheet } from "@/components/reviews/reply-sheet";
import { ReportSheet } from "@/components/reviews/report-sheet";
import { ReviewRow, type Review } from "@/components/reviews/review-row";
import { reviewMemberships } from "@/logic/access";
import { whenOf } from "@/lib/when";

type Filter = "all" | "unanswered";
type State =
  | { kind: "loading" }
  | { kind: "ready"; summary: ReviewSummary; items: Review[]; next: string | null }
  | { kind: "forbidden" }
  | { kind: "error" }
  | { kind: "offline" };

const PAGE = 20;

/**
 * Reviews (the business's side of what people wrote): of its places, and for an organizer of its events, one list each
 * under a Places / Events switch that only has what the business does. The rating, every review newest first with the
 * business's own reply, "Not answered" to find the ones still waiting, a reply that can be written, changed or taken
 * back, and a report to staff for a review that breaks the rules. An inbox notice opens it on the business and scope it
 * is about, for an event review on that event (`?orgId`, `?scope=events`, `?eventId`). Needs `reviews.respond`.
 */
export default function ReviewsScreen() {
  const { api, t, language, signedIn, display } = useApp();
  const toast = useToast();
  const { value: access } = useAccess();
  const params = useLocalSearchParams<{ orgId?: string; scope?: string; eventId?: string }>();
  const [attempt, setAttempt] = useState(0);
  const [filter, setFilter] = useState<Filter>("all");
  const [chosenOrg, setChosenOrg] = useState<string | undefined>();
  const [chosenScope, setChosenScope] = useState<ReviewScope | undefined>();
  // The event a notice named, until the person asks for all events.
  const [eventId, setEventId] = useState<string | undefined>(params.eventId);
  // The answer belongs to the view it was asked for: another view shows the skeleton, never the last list.
  const [loaded, setLoaded] = useState<{ view: string; state: State } | null>(null);
  const [more, setMore] = useState<"idle" | "busy" | "failed">("idle");
  const [replying, setReplying] = useState<Review | null>(null);
  const [reporting, setReporting] = useState<Review | null>(null);
  // The business's events to choose from (upcoming, then past), for the Events scope; the list a role without the right to
  // list events gets is empty, and then only the event a notice named can be shown.
  const [picking, setPicking] = useState(false);
  const [choices, setChoices] = useState<{ orgId: string; list: EventChoice[] } | null>(null);

  const members = useMemo(
    () => (access.state === "ready" ? reviewMemberships(access.access) : []),
    [access],
  );
  const org = members.find((m) => m.orgId === (chosenOrg ?? params.orgId)) ?? members[0];
  const orgId = org?.orgId;
  const scopes = reviewScopes(org?.capabilities ?? []);
  const scope = reviewScopeOf(chosenScope ?? params.scope, scopes);
  const events = scope === "events";
  const view = `${orgId}|${scope}|${filter}|${events ? (eventId ?? "") : ""}`;
  const state: State = loaded && loaded.view === view ? loaded.state : { kind: "loading" };

  useEffect(() => {
    if (!orgId) return;
    let cancelled = false;
    const done = (next: State) => {
      if (cancelled) return;
      setMore("idle");
      setLoaded({ view, state: next });
    };
    const paging = { unanswered: filter === "unanswered", limit: PAGE };
    const request = events
      ? api.GET("/v1/orgs/{orgId}/event-reviews", {
          params: { path: { orgId }, query: { ...paging, eventId } },
        })
      : api.GET("/v1/orgs/{orgId}/reviews", { params: { path: { orgId }, query: paging } });
    void request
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
  }, [api, orgId, events, eventId, filter, view, attempt]);

  const wantsEvents = events && orgId !== undefined;
  useEffect(() => {
    if (!wantsEvents || !orgId) return;
    let cancelled = false;
    const load = (tab: "UPCOMING" | "PAST") =>
      api
        .GET("/v1/orgs/{orgId}/events", { params: { path: { orgId }, query: { tab, limit: 100 } } })
        .then((r) => r.data?.items ?? [])
        .catch(() => []);
    void Promise.all([load("UPCOMING"), load("PAST")]).then(([upcoming, past]) => {
      if (cancelled) return;
      const seen = new Set<string>();
      const list = [...upcoming, ...past]
        .filter((e) => !seen.has(e.id) && seen.add(e.id))
        .map((e) => ({
          id: e.id,
          title: e.title || t("evrev.untitled"),
          when: e.nextStartsAt
            ? (() => {
                const w = whenOf(e.nextStartsAt, display, e.timezone);
                return `${w.line}\n${w.secondLine}`;
              })()
            : undefined,
        }));
      setChoices({ orgId, list });
    });
    return () => {
      cancelled = true;
    };
  }, [api, t, display, wantsEvents, orgId]);

  const showMore = () => {
    if (!orgId || state.kind !== "ready" || !state.next) return;
    setMore("busy");
    const paging = { unanswered: filter === "unanswered", cursor: state.next, limit: PAGE };
    const request = events
      ? api.GET("/v1/orgs/{orgId}/event-reviews", {
          params: { path: { orgId }, query: { ...paging, eventId } },
        })
      : api.GET("/v1/orgs/{orgId}/reviews", { params: { path: { orgId }, query: paging } });
    void request
      .then(({ data }) => {
        if (!data) return setMore("failed");
        setMore("idle");
        setLoaded((l) => {
          if (!l || l.view !== view || l.state.kind !== "ready") return l;
          const have = new Set(l.state.items.map((i) => i.id));
          return {
            view,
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
        const unanswered = l.view.split("|")[2] === "unanswered";
        const items = l.state.items.flatMap((i) =>
          i.id !== review.id ? [i] : unanswered && review.response ? [] : [review],
        );
        return { ...l, state: { ...l.state, items } };
      }),
    [],
  );

  const title = <Stack.Screen options={{ title: t("portal.reviews.title") }} />;
  if (signedIn === false || access.state === "signed-out")
    return (
      <Screen edges={[]}>
        {title}
        <SignInPanel />
      </Screen>
    );
  if (access.state === "error")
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
  if (access.state === "loading")
    return (
      <Screen edges={[]}>
        {title}
        <SkeletonRows count={4} />
      </Screen>
    );
  if (access.access.memberships.length === 0)
    return (
      <Screen edges={[]}>
        {title}
        <EmptyState title={t("mobile.schedule.noBusinesses")} />
      </Screen>
    );
  if (!org)
    return (
      <Screen edges={[]}>
        {title}
        <Banner tone="info">{t("business-app-gaps2.reviews.forbidden")}</Banner>
      </Screen>
    );

  // The events to choose from, and the one a notice named when it is not among them (its title is on its reviews).
  const named = events && eventId ? state.kind === "ready" && state.items[0] : undefined;
  const eventTitle = named && "eventTitle" in named ? named.eventTitle : undefined;
  const list = choices && choices.orgId === orgId ? choices.list : [];
  const options: EventChoice[] =
    eventId && !list.some((c) => c.id === eventId)
      ? [...list, { id: eventId, title: eventTitle ?? t("evrev.untitled") }]
      : list;
  const chosen = options.find((c) => c.id === eventId);
  return (
    <Screen edges={[]}>
      {title}
      <Text role="body" tone="muted">
        {t(events ? "evrev.intro" : "portal.reviews.intro")}
      </Text>
      {members.length > 1 ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[2] }}>
          {members.map((m) => (
            <Chip
              key={m.orgId}
              label={m.orgName}
              selected={m.orgId === org.orgId}
              onPress={() => {
                setChosenOrg(m.orgId);
                setChosenScope(undefined);
                setEventId(undefined);
              }}
            />
          ))}
        </View>
      ) : null}
      {scopes.length > 1 ? (
        <ScopeTabs
          label={t("portal.reviews.title")}
          value={scope}
          onChange={(next) => {
            setChosenScope(next);
            setEventId(undefined);
          }}
          tabs={scopes.map((s) => ({
            value: s,
            label: t(s === "events" ? "search.scope.events" : "search.scope.places"),
          }))}
        />
      ) : null}
      {state.kind === "loading" ? (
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
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[2] }}>
            <Chip
              label={t("portal.reviews.all")}
              selected={filter === "all"}
              onPress={() => setFilter("all")}
            />
            <Chip
              label={t("portal.reviews.unanswered")}
              selected={filter === "unanswered"}
              onPress={() => setFilter("unanswered")}
            />
          </View>
          {events && options.length > 0 ? (
            <View style={{ flexDirection: "row" }}>
              <Chip
                icon="chevronDown"
                label={t("business-gaps-3.picker.chip", {
                  event: chosen?.title ?? t("evrev.filter.allEvents"),
                })}
                selected={eventId !== undefined}
                onPress={() => setPicking(true)}
              />
            </View>
          ) : null}
          {state.items.length === 0 ? (
            <EmptyState
              icon="star"
              title={
                filter === "unanswered"
                  ? t("business-app-gaps2.reviews.unansweredEmpty")
                  : t(events ? "evrev.empty" : "portal.reviews.empty")
              }
              body={events && filter === "all" ? t("eventReviews.list.noneHint") : undefined}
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
      <EventPickerSheet
        visible={picking}
        choices={options}
        value={eventId}
        onChoose={(next) => {
          setEventId(next);
          setPicking(false);
        }}
        onClose={() => setPicking(false)}
      />
      <ReplySheet
        orgId={orgId ?? ""}
        scope={scope}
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
        scope={scope}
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
