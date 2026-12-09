import {
  Button,
  Divider,
  EmptyState,
  openWeb,
  ScreenScroll,
  Section,
  Skeleton,
  Text,
  useApp,
} from "@beavent/native";
import { layout, space } from "@beavent/ui";
import { eventStartText, pick, price } from "@beavent/venue";
import type { Schemas } from "@beavent/api-client";
import { Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { PlaceImage } from "../../../components/marketplace/place-image";

type PublicEvent = Schemas["PublicEvent"];
type TicketOptions = Schemas["TicketOptions"];
type Load =
  | { state: "loading" }
  | { state: "error" }
  | { state: "missing" }
  | { state: "ready"; event: PublicEvent; tickets: TicketOptions | null };

const SELLING = ["PUBLISHED", "SALES_PAUSED", "POSTPONED"];

/** The text in the reader's language, else the one it was written in, else any. */
const text = <T,>(texts: Record<string, T> | undefined, language: string, source: string) =>
  texts?.[language] ?? texts?.[source] ?? (texts ? Object.values(texts)[0] : undefined);

/**
 * Event page (E-05), opened from Explore or a link (`beavent://e/<organizer>/<event>`). Picture, name, when and where,
 * the ticket types with their prices, and what it is. Buying tickets in the app is the next slice (E-06…E-10); until
 * then the one action opens the same event on the web, where tickets are sold.
 */
export default function EventScreen() {
  const { organizer, event: slug } = useLocalSearchParams<{ organizer: string; event: string }>();
  const { api, t, language, colors } = useApp();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!organizer || !slug) return;
    let cancelled = false;
    (async () => {
      const path = { organizerSlug: organizer, eventSlug: slug };
      const found = await api.GET("/v1/public/events/{organizerSlug}/{eventSlug}", {
        params: { path },
      });
      if (cancelled) return;
      if (found.response.status === 404) return setLoad({ state: "missing" });
      if (!found.data) return setLoad({ state: "error" });
      const selling = SELLING.includes(found.data.status);
      const tickets = selling
        ? ((
            await api
              .GET("/v1/public/events/{organizerSlug}/{eventSlug}/tickets", {
                params: { path, query: {} },
              })
              .catch(() => undefined)
          )?.data ?? null)
        : null;
      if (!cancelled) setLoad({ state: "ready", event: found.data, tickets });
    })().catch(() => !cancelled && setLoad({ state: "error" }));
    return () => {
      cancelled = true;
    };
  }, [api, organizer, slug, attempt]);

  const retry = () => {
    setLoad({ state: "loading" });
    setAttempt((n) => n + 1);
  };

  if (load.state !== "ready") {
    return (
      <SafeAreaView edges={[]} style={{ flex: 1, backgroundColor: colors.background }}>
        <Stack.Screen options={{ title: "" }} />
        <View style={{ padding: layout.gutter, gap: space[4] }}>
          {load.state === "loading" ? (
            <>
              <Skeleton width="100%" height={180} />
              <Skeleton height={28} width="70%" />
              <Skeleton height={18} width="50%" />
              <Skeleton height={18} width="60%" />
            </>
          ) : (
            <EmptyState
              title={t(load.state === "missing" ? "event.page.notFound" : "event.page.error")}
              action={
                load.state === "error" ? { label: t("action.retry"), onPress: retry } : undefined
              }
            />
          )}
        </View>
      </SafeAreaView>
    );
  }

  const { event, tickets } = load;
  const copy = text(event.translations, language, event.sourceLanguage);
  const zone = event.schedule?.timezone ?? "Africa/Addis_Ababa";
  const first = event.schedule?.startsAt ?? event.occurrences[0]?.startsAt;
  const when = first ? eventStartText(first, zone, language) : null;
  const where = event.place
    ? [event.place.name, event.place.landmark, pick(event.place.area, language)]
        .filter(Boolean)
        .join(" · ")
    : event.format === "ONLINE"
      ? t("event.online")
      : null;
  const selling = SELLING.includes(event.status);

  return (
    <SafeAreaView edges={["bottom"]} style={{ flex: 1, backgroundColor: colors.background }}>
      <Stack.Screen options={{ title: "" }} />
      <ScreenScroll top>
        <PlaceImage
          uri={event.coverVariants.w960 ?? event.coverUrl}
          name={copy?.title ?? ""}
          width="100%"
          aspectRatio={2 / 1}
        />
        <View style={{ gap: space[2] }}>
          <Text role="title1" accessibilityRole="header">
            {copy?.title ?? ""}
          </Text>
          <Text role="label" tone="muted">
            {t("event.by", { name: event.organizer.name })}
          </Text>
        </View>

        <Section title={t("event.when")}>
          {when ? <Text role="body">{when}</Text> : null}
          {event.occurrenceCount > 1 ? (
            <Text role="label" tone="muted">
              {t("event.dates.more", { count: event.occurrenceCount - 1 })}
            </Text>
          ) : null}
        </Section>

        {where ? (
          <Section title={t("event.where")}>
            <Text role="body">{where}</Text>
          </Section>
        ) : null}

        {tickets && tickets.items.length > 0 ? (
          <Section title={t("event.tickets")}>
            <View>
              {tickets.items.map((x, index) => (
                <View key={x.id}>
                  {index > 0 ? <Divider inset={0} /> : null}
                  <View
                    style={{
                      flexDirection: "row",
                      justifyContent: "space-between",
                      gap: space[4],
                      paddingVertical: space[3],
                    }}
                  >
                    <View style={{ flex: 1, gap: space[1] }}>
                      <Text role="bodyStrong">{pick(x.name, language)}</Text>
                      {x.state !== "ON_SALE" ? (
                        <Text role="label" tone="muted">
                          {t(
                            x.state === "SOLD_OUT"
                              ? "event.ticket.soldOut"
                              : x.state === "ENDED"
                                ? "event.ticket.ended"
                                : x.state === "PAUSED"
                                  ? "event.ticket.paused"
                                  : "event.ticket.notYetPlain",
                          )}
                        </Text>
                      ) : x.left !== undefined && x.left <= 10 ? (
                        <Text role="label" tone="muted">
                          {t("event.ticket.left", { count: x.left })}
                        </Text>
                      ) : null}
                    </View>
                    <Text role="bodyStrong" numeric>
                      {x.pricing === "FREE" || x.priceMinor === 0
                        ? t("event.ticket.free")
                        : price(x.priceMinor, x.currency, language)}
                    </Text>
                  </View>
                </View>
              ))}
            </View>
          </Section>
        ) : null}

        {copy?.summary || copy?.description ? (
          <Section title={t("event.about")}>
            {copy.summary ? <Text role="body">{copy.summary}</Text> : null}
            {copy.description ? <Text role="body">{copy.description}</Text> : null}
          </Section>
        ) : null}
      </ScreenScroll>

      {selling ? (
        <View
          style={{
            paddingHorizontal: layout.gutter,
            paddingVertical: space[3],
            gap: space[2],
            backgroundColor: colors.background,
            borderTopWidth: StyleSheet.hairlineWidth,
            borderTopColor: colors.border,
          }}
        >
          <Text role="caption" tone="muted">
            {t("event.page.buyHint")}
          </Text>
          <Button
            block
            variant="primary"
            label={t("event.page.buyOnWeb")}
            onPress={() => void openWeb(`/e/${organizer}/${slug}`)}
          />
        </View>
      ) : null}
    </SafeAreaView>
  );
}
