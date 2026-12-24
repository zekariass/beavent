import {
  Button,
  CheckRow,
  Divider,
  EmptyState,
  Screen,
  Section,
  SkeletonRows,
  Text,
  useApp,
} from "@beavent/native";
import { layout, space } from "@beavent/ui";
import { pick, type Followed, type SearchItem } from "@beavent/venue";
import { Stack, useRouter } from "expo-router";
import { Fragment, useEffect, useState } from "react";
import { View } from "react-native";

import { EventResultRow } from "@/components/marketplace/event-result-row";

/** The businesses the person follows: a choice about hearing from each, and a way to stop. */
export default function FollowingScreen() {
  const { api, t, language, signedIn } = useApp();
  const router = useRouter();
  const [items, setItems] = useState<Followed[] | null | "error">(null);
  // What the followed organizers have coming up. A failed answer leaves the section out: the list below still works.
  const [events, setEvents] = useState<SearchItem[] | null>(null);

  useEffect(() => {
    if (!signedIn) return;
    let cancelled = false;
    api
      .GET("/v1/me/follows")
      .then(({ data }) => !cancelled && setItems(data?.items ?? "error"))
      .catch(() => !cancelled && setItems("error"));
    api
      .GET("/v1/me/followed-events")
      .then(({ data }) => !cancelled && setEvents(data?.items ?? []))
      .catch(() => !cancelled && setEvents([]));
    return () => {
      cancelled = true;
    };
  }, [api, signedIn]);

  const update = (slug: string, patch: Partial<Followed> | null) =>
    setItems((list) =>
      Array.isArray(list)
        ? patch === null
          ? list.filter((f) => f.businessSlug !== slug)
          : list.map((f) => (f.businessSlug === slug ? { ...f, ...patch } : f))
        : list,
    );

  return (
    <Screen edges={[]}>
      <Stack.Screen options={{ title: t("following.title") }} />
      {!signedIn ? (
        <EmptyState
          title={t("following.title")}
          body={t("following.signedOut")}
          action={{
            label: t("nav.signIn"),
            variant: "primary",
            onPress: () => router.push("/sign-in"),
          }}
        />
      ) : items === null ? (
        <SkeletonRows count={3} />
      ) : items === "error" ? (
        <EmptyState title={t("results.error")} />
      ) : items.length === 0 ? (
        <EmptyState title={t("following.empty.title")} body={t("following.empty.body")} />
      ) : (
        <View style={{ gap: layout.sectionGap }}>
          <Section title={t("following.events.title")}>
            {events === null ? (
              <SkeletonRows count={2} />
            ) : events.length === 0 ? (
              <Text role="body" tone="muted">
                {t("following.events.empty")}
              </Text>
            ) : (
              <View>
                {events.map((event, index) => (
                  <Fragment key={event.id}>
                    {index > 0 ? <Divider inset={0} /> : null}
                    <EventResultRow
                      item={event}
                      onOpen={() =>
                        router.push(`/e/${event.businessSlug}/${event.eventSlug ?? ""}`)
                      }
                    />
                  </Fragment>
                ))}
              </View>
            )}
          </Section>
          <Section title={t("following.list.title")}>
            <View style={{ gap: space[4] }}>
              {items.map((f) => (
                <View key={f.businessSlug} style={{ gap: space[1] }}>
                  <Text role="bodyStrong" onPress={() => router.push(`/b/${f.businessSlug}`)}>
                    {f.name}
                  </Text>
                  <Text role="label" tone="muted">
                    {pick(f.category, language)}
                  </Text>
                  <CheckRow
                    title={t("following.notify")}
                    checked={f.notifications}
                    onPress={() => {
                      const next = !f.notifications;
                      update(f.businessSlug, { notifications: next });
                      api
                        .PUT("/v1/me/follows/{businessSlug}", {
                          params: { path: { businessSlug: f.businessSlug } },
                          body: { notifications: next },
                        })
                        .then(
                          ({ response }) =>
                            !response.ok && update(f.businessSlug, { notifications: !next }),
                        )
                        .catch(() => update(f.businessSlug, { notifications: !next }));
                    }}
                  />
                  <View style={{ flexDirection: "row" }}>
                    <Button
                      variant="secondary"
                      size="sm"
                      label={t("follow.stop")}
                      onPress={() => {
                        update(f.businessSlug, null);
                        void api.DELETE("/v1/me/follows/{businessSlug}", {
                          params: { path: { businessSlug: f.businessSlug } },
                        });
                      }}
                    />
                  </View>
                </View>
              ))}
            </View>
          </Section>
        </View>
      )}
    </Screen>
  );
}
