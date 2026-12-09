import type { Schemas } from "@beavent/api-client";
import { formatDualTime } from "@beavent/calendar";
import {
  Button,
  Chip,
  Divider,
  DualLine,
  EmptyState,
  ScreenScroll,
  Section,
  Skeleton,
  SkeletonRows,
  Text,
  useApp,
  webUrl,
} from "@beavent/native";
import { layout, radius, space } from "@beavent/ui";
import { pick } from "@beavent/venue";
import { Stack, useFocusEffect, useLocalSearchParams, useRouter, type Href } from "expo-router";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Linking, Share, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { EventDetails } from "@/components/event/event-details";
import { HeartButton } from "@/components/marketplace/heart-button";
import { PlaceImage } from "@/components/marketplace/place-image";
import { EventReviewsList } from "@/components/reviews/event-reviews-list";
import { RatingLine } from "@/components/reviews/rating-line";
import { CodeField } from "@/components/tickets/code-field";
import { EventStateBanner } from "@/components/tickets/event-state-banner";
import { GetTicketsBar } from "@/components/tickets/get-tickets-bar";
import { PostponedChoice } from "@/components/tickets/postponed-choice";
import { StickyBar, STICKY_BAR_SPACE } from "@/components/tickets/sticky-bar";
import { TicketSelector } from "@/components/tickets/ticket-selector";
import { useEventHoldings } from "@/hooks/use-event-holdings";
import { useSavedEvent } from "@/hooks/use-saved-event";
import { useTicketOptions } from "@/hooks/use-ticket-options";
import { asksTickets, datesToList, mapUrl, showReviews } from "@/tickets/event-page.ts";
import {
  checkoutHref,
  clampSelection,
  firstSaleAt,
  saleState,
  type SaleState,
  type Selection,
} from "@/tickets/model.ts";
import { eventWhen } from "@/wallet/format.ts";

type PublicEvent = Schemas["PublicEvent"];
type Load =
  | { state: "loading" }
  | { state: "error" }
  | { state: "offline" }
  | { state: "missing" }
  | { state: "ready"; event: PublicEvent };

/** Where an event is held when its time zone is not given (the platform starts in Ethiopia). */
const DEFAULT_ZONE = "Africa/Addis_Ababa";

/**
 * Event page (E-05, frames B4 and EV1 to EV4), opened from Explore or a link (`beavent://e/<organizer>/<event>`). The
 * picture, name, kind, organizer, when and where (in the event's time zone, with both clocks), the ticket types with a
 * stepper each, and a sticky "Get tickets" bar that opens the checkout with the chosen quantities. The states of the
 * event come first: sold out, not on sale yet, paused, cancelled (with the refund for a ticket holder), postponed (a
 * holder keeps the tickets or asks for the money back). Below: what the organizer wrote, the reviews, the heart and
 * share. Signed out is fine: the checkout asks for the sign-in when it is needed (DD10).
 */
export default function EventScreen() {
  const { organizer, event: slug } = useLocalSearchParams<{ organizer: string; event: string }>();
  const { api, t, colors } = useApp();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!organizer || !slug) return;
    let cancelled = false;
    api
      .GET("/v1/public/events/{organizerSlug}/{eventSlug}", {
        params: { path: { organizerSlug: organizer, eventSlug: slug } },
      })
      .then(({ data, response }) => {
        if (cancelled) return;
        if (response.status === 404) setLoad({ state: "missing" });
        else setLoad(data ? { state: "ready", event: data } : { state: "error" });
      })
      .catch(() => !cancelled && setLoad({ state: "offline" }));
    return () => {
      cancelled = true;
    };
  }, [api, organizer, slug, attempt]);

  if (load.state === "ready")
    return <EventView key={load.event.id} organizer={organizer!} slug={slug!} event={load.event} />;

  return (
    <SafeAreaView edges={[]} style={{ flex: 1, backgroundColor: colors.background }}>
      <Stack.Screen options={{ title: "" }} />
      <View style={{ padding: layout.gutter, gap: space[4] }}>
        {load.state === "loading" ? (
          <>
            <Skeleton width="100%" height={180} />
            <Skeleton height={28} width="70%" />
            <Skeleton height={18} width="50%" />
            <SkeletonRows count={3} />
          </>
        ) : (
          <EmptyState
            title={t(load.state === "missing" ? "event.page.notFound" : "event.page.error")}
            body={load.state === "offline" ? t("events.checkout.offline") : undefined}
            action={
              load.state === "missing"
                ? undefined
                : {
                    label: t("action.retry"),
                    onPress: () => {
                      setLoad({ state: "loading" });
                      setAttempt((n) => n + 1);
                    },
                  }
            }
          />
        )}
      </View>
    </SafeAreaView>
  );
}

function EventView({
  organizer,
  slug,
  event,
}: {
  organizer: string;
  slug: string;
  event: PublicEvent;
}) {
  const { t, language, display, colors } = useApp();
  const router = useRouter();
  const sells = asksTickets(event.status);
  const [chosenDate, setChosenDate] = useState<string | undefined>(undefined);
  const [chosen, setChosen] = useState<Selection>({});
  const tickets = useTicketOptions(organizer, slug, chosenDate, "", sells);
  const saved = useSavedEvent(event.id);
  const holdings = useEventHoldings(
    event.id,
    event.status === "CANCELLED" ? "affected" : "valid",
    event.status === "CANCELLED" || event.status === "POSTPONED",
  );

  // Back from the checkout (for example from "just taken"): the ticket types are asked again, so what is left is true.
  const seen = useRef(false);
  const refresh = tickets.refresh;
  useFocusEffect(
    useCallback(() => {
      if (seen.current && sells) refresh();
      seen.current = true;
    }, [refresh, sells]),
  );

  // Whatever is no longer for sale (or over what is left) is not in the selection once the list says so.
  const options = tickets.options;
  const items = options?.items;
  const selection = items ? clampSelection(chosen, items) : chosen;

  const text = event.translations[language] ?? event.translations[event.sourceLanguage];
  const copy = text ?? Object.values(event.translations)[0];
  const title = copy?.title ?? "";
  const about = [copy?.summary, copy?.description].filter(Boolean).join("\n\n");
  const zone = event.schedule?.timezone ?? event.pattern?.timezone ?? DEFAULT_ZONE;
  const date = chosenDate ?? options?.occurrenceId ?? event.occurrences[0]?.id;
  const startsAt =
    event.occurrences.find((o) => o.id === date)?.startsAt ??
    options?.startsAt ??
    event.schedule?.startsAt ??
    event.occurrences[0]?.startsAt;

  let sale: SaleState = saleState(event.status, sells ? (items ?? null) : null);
  if (sale === "open" && options?.salesPaused && items?.every((o) => o.pricing !== "FREE"))
    sale = "paused";
  const salesAt = items ? firstSaleAt(items) : undefined;
  const mine = holdings.length > 0;
  const cancelled = sale === "cancelled";

  const when = startsAt ? eventWhen({ startsAt, timezone: zone }, display) : null;
  const doors = event.schedule?.doorsOpenAt
    ? formatDualTime(event.schedule.doorsOpenAt, { ...display, timeZone: zone }).primary
    : null;
  const place = event.place;
  const map = mapUrl(place);
  const where = place
    ? [place.landmark, place.addressLine, pick(place.area, language) || place.city]
        .filter(Boolean)
        .join(" · ")
    : "";
  const dates = datesToList(event.occurrences, event.occurrenceCount);

  const share = () =>
    void Share.share({
      message: `${t("eventPage.share.message", { title })}\n${webUrl(`/e/${organizer}/${slug}`)}`,
    }).catch(() => undefined);

  const explore = (
    <Button
      block
      variant={mine && (sale === "cancelled" || sale === "postponed") ? "secondary" : "primary"}
      label={t("tickets.state.cancelled.explore")}
      onPress={() => router.push("/")}
    />
  );
  // The bar: buy when it is selling, otherwise a way out. A postponed event's holder has the choice in the notice.
  let bar: ReactNode = null;
  let barSpace = STICKY_BAR_SPACE;
  if (sale === "open") {
    if (options && items && items.length > 0)
      bar = (
        <GetTicketsBar
          selection={selection}
          options={items}
          allIn={tickets.allIn}
          onPress={() =>
            router.push(
              checkoutHref({
                organizer,
                event: slug,
                selection,
                occurrenceId: options.occurrenceId,
                accessCode: tickets.accessCode,
              }) as Href,
            )
          }
        />
      );
  } else if (sale === "postponed" && mine) {
    bar = null;
  } else if (sale === "cancelled" && holdings[0]) {
    barSpace = STICKY_BAR_SPACE * 2;
    bar = (
      <StickyBar>
        <View style={{ flex: 1, gap: space[2] }}>
          <Button
            block
            label={t("tickets.state.cancelled.track")}
            onPress={() => router.push(`/event-order/${holdings[0]!.id}` as Href)}
          />
          {explore}
        </View>
      </StickyBar>
    );
  } else {
    bar = (
      <StickyBar>
        <View style={{ flex: 1 }}>{explore}</View>
      </StickyBar>
    );
  }

  const hasList = sells && items && items.length > 0;

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <Stack.Screen
        options={{
          title: "",
          headerRight: () => (
            <View style={{ flexDirection: "row", alignItems: "center" }}>
              <Button variant="tertiary" size="sm" label={t("eventPage.share")} onPress={share} />
              <HeartButton name={title} saved={saved.saved} onPress={saved.toggle} />
            </View>
          ),
        }}
      />
      <SafeAreaView edges={[]} style={{ flex: 1 }}>
        <ScreenScroll top>
          <PlaceImage
            uri={event.coverVariants.w960 ?? event.coverUrl}
            name={title}
            width="100%"
            aspectRatio={2 / 1}
          />

          <View style={{ gap: space[2] }}>
            <View
              style={{
                alignSelf: "flex-start",
                backgroundColor: colors.surface,
                borderRadius: radius.full,
                paddingHorizontal: space[3],
                paddingVertical: space[1],
              }}
            >
              <Text role="label">{pick(event.category, language)}</Text>
            </View>
            <Text role="title1" tone={cancelled ? "muted" : "default"} accessibilityRole="header">
              {title}
            </Text>
            <Text role="label" tone="muted">
              {t("event.by", { name: event.organizer.name })}
            </Text>
            {event.rating !== undefined && event.ratingCount ? (
              <View style={{ alignSelf: "flex-start" }}>
                <RatingLine average={event.rating} count={event.ratingCount} />
              </View>
            ) : null}
          </View>

          <EventStateBanner
            state={sale}
            timezone={zone}
            salesAt={salesAt}
            newStartsAt={startsAt}
            yours={mine}
          >
            {sale === "postponed" && mine
              ? holdings.map((o) => (
                  <View key={o.id} style={{ gap: space[2] }}>
                    {holdings.length > 1 ? (
                      <Text role="label" tone="muted">
                        {t("eventPage.order", { number: o.number })}
                      </Text>
                    ) : null}
                    <PostponedChoice orderId={o.id} />
                  </View>
                ))
              : null}
          </EventStateBanner>

          <View>
            <View style={{ gap: space[1], paddingVertical: space[3] }}>
              <Text role="caption" tone="muted">
                {t("event.when")}
              </Text>
              {when ? (
                <>
                  <View style={{ opacity: cancelled ? 0.7 : 1 }}>
                    <DualLine value={when.date} role="bodyStrong" />
                  </View>
                  {cancelled ? (
                    <Text role="body" tone="muted">
                      {t("eventPage.cancelled")}
                    </Text>
                  ) : (
                    <DualLine value={when.time} />
                  )}
                  {doors && !cancelled ? (
                    <Text role="label" tone="muted">
                      {t("event.doors", { time: doors })}
                    </Text>
                  ) : null}
                </>
              ) : null}
            </View>
            {place || event.format !== "IN_PERSON" ? <Divider inset={0} /> : null}
            {place ? (
              <View style={{ gap: space[1], paddingVertical: space[3] }}>
                <Text role="caption" tone="muted">
                  {t("event.where")}
                </Text>
                <Text role="bodyStrong">{place.name}</Text>
                {where ? (
                  <Text role="label" tone="muted">
                    {where}
                  </Text>
                ) : null}
                {map ? (
                  <Button
                    variant="tertiary"
                    size="sm"
                    label={t("event.map")}
                    onPress={() => void Linking.openURL(map)}
                  />
                ) : null}
              </View>
            ) : null}
            {event.format !== "IN_PERSON" ? (
              <View style={{ gap: space[1], paddingVertical: space[3] }}>
                {!place ? (
                  <Text role="caption" tone="muted">
                    {t("event.where")}
                  </Text>
                ) : null}
                <Text role="body">
                  {event.onlineProvider
                    ? t("event.onlineVia", { provider: event.onlineProvider })
                    : t("event.online")}
                </Text>
              </View>
            ) : null}
          </View>

          {event.occurrenceCount > 1 && event.occurrences.length > 1 ? (
            <Section title={t("event.dates")}>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[2] }}>
                {dates.shown.map((o) => {
                  const w = eventWhen({ startsAt: o.startsAt, timezone: zone }, display);
                  return (
                    <Chip
                      key={o.id}
                      label={`${w.date.primary} · ${w.time.primary}`}
                      selected={o.id === date}
                      onPress={() => {
                        if (o.id === date) return;
                        setChosenDate(o.id);
                        setChosen({});
                      }}
                    />
                  );
                })}
              </View>
              {dates.more > 0 ? (
                <Text role="caption" tone="muted">
                  {t("event.dates.more", { count: dates.more })}
                </Text>
              ) : null}
            </Section>
          ) : null}

          {sells && tickets.status !== "ready" ? (
            <Section title={t("event.tickets")}>
              {tickets.status === "loading" ? (
                <SkeletonRows count={2} />
              ) : (
                <View style={{ gap: space[3], alignItems: "flex-start" }}>
                  <Text role="body" tone="muted">
                    {t(
                      tickets.status === "offline"
                        ? "events.checkout.offline"
                        : "eventPage.tickets.error",
                    )}
                  </Text>
                  <Button variant="secondary" label={t("action.retry")} onPress={refresh} />
                </View>
              )}
            </Section>
          ) : null}

          {hasList && options ? (
            <Section
              title={
                event.occurrenceCount > 1 && when
                  ? t("event.tickets.for", { date: when.date.primary })
                  : t("event.tickets")
              }
            >
              {options.occurrenceId !== date ? (
                <SkeletonRows count={2} />
              ) : (
                <TicketSelector
                  options={items}
                  selection={selection}
                  onChange={setChosen}
                  allIn={tickets.allIn}
                  maxPerOrder={event.settings.maxTicketsPerOrder}
                  timezone={zone}
                  sourceLanguage={event.sourceLanguage}
                  disabled={sale !== "open"}
                />
              )}
              {sale === "open" || sale === "soldOut" ? <CodeField unlock={tickets.unlock} /> : null}
            </Section>
          ) : null}

          <EventDetails event={event} description={about} />

          {showReviews(event.status, event.ratingCount) ? (
            <EventReviewsList
              organizerSlug={organizer}
              eventSlug={slug}
              organizerName={event.organizer.name}
            />
          ) : null}
          <View style={{ height: bar ? barSpace : 0 }} />
        </ScreenScroll>
      </SafeAreaView>
      {bar}
    </View>
  );
}
