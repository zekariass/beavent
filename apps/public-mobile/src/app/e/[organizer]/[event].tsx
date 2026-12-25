import { isProblem, type Schemas } from "@beavent/api-client";
import { formatDualDate, formatDualTime } from "@beavent/calendar";
import {
  BottomSheet,
  Button,
  Chip,
  EmptyState,
  GradientBand,
  Icon,
  IconButton,
  Section,
  SignInPanel,
  Skeleton,
  SkeletonRows,
  StickyActionBar,
  Text,
  useApp,
  useToast,
  webUrl,
} from "@beavent/native";
import { layout, space } from "@beavent/ui";
import { pick, price } from "@beavent/venue";
import { Image } from "expo-image";
import { Stack, useFocusEffect, useLocalSearchParams, useRouter, type Href } from "expo-router";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Platform, ScrollView, Share, View, useWindowDimensions } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

import { EventMapCard } from "@/components/event/event-map-card";
import { EventDetails } from "@/components/event/event-details";
import { EventReviewsList } from "@/components/reviews/event-reviews-list";
import { ChooseTicketsSheet } from "@/components/tickets/choose-tickets-sheet";
import { EventStateBanner } from "@/components/tickets/event-state-banner";
import { JoinWaitlistSheet } from "@/components/tickets/join-waitlist-sheet";
import { PostponedChoice } from "@/components/tickets/postponed-choice";
import { TicketSelector } from "@/components/tickets/ticket-selector";
import { useEventHoldings } from "@/hooks/use-event-holdings";
import { useEventWaitlist } from "@/hooks/use-event-waitlist";
import { useFollowing } from "@/hooks/use-following";
import { useSavedEvent } from "@/hooks/use-saved-event";
import { useTicketOptions } from "@/hooks/use-ticket-options";
import {
  asksTickets,
  canAskPostponementRefund,
  datesToList,
  eventStanding,
  showReviews,
} from "@/tickets/event-page.ts";
import {
  checkoutHref,
  clampSelection,
  firstSaleAt,
  saleState,
  type SaleState,
  type Selection,
} from "@/tickets/model.ts";
import { directionsUrl } from "@/wallet/actions.ts";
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
  const { api, t, language, display, colors, signedIn } = useApp();
  const router = useRouter();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const following = useFollowing();
  const [choosing, setChoosing] = useState(false);
  const sells = asksTickets(event.status);
  const [chosenDate, setChosenDate] = useState<string | undefined>(undefined);
  const [chosen, setChosen] = useState<Selection>({});
  const tickets = useTicketOptions(organizer, slug, chosenDate, "", sells);
  const saved = useSavedEvent(event.id);
  // A moved date leaves the status at PUBLISHED: `postponement` says it moved (and until when money can be asked back).
  const standing = eventStanding(event);
  const moved = standing.state === "postponed";
  const holdings = useEventHoldings(
    event.id,
    event.status === "CANCELLED" ? "affected" : "valid",
    event.status === "CANCELLED" || moved,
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
  // A moved event that still sells tells its holders the new date; one that sold out says so first.
  const shown: SaleState = moved && (sale === "open" || sale === "postponed") ? "postponed" : sale;
  const mine = holdings.length > 0;
  const askable = standing.refundOpen ? holdings.filter(canAskPostponementRefund) : [];
  const cancelled = sale === "cancelled";

  // The waitlist of a sold-out ticket type (M-EV-03), when the organizer keeps one, and "Remind me" before sales open
  // (M-EV-04). Both need the sign-in, asked in place (DD10).
  const soldOutTypes = (items ?? []).filter((o) => o.state === "SOLD_OUT");
  const canWait =
    event.status === "PUBLISHED" &&
    options?.waitlist === true &&
    options.occurrenceId === date &&
    soldOutTypes.length > 0;
  const remindable = event.status === "PUBLISHED" && sale === "notYet";
  const waitlist = useEventWaitlist(event.id, canWait || remindable);
  const myEntry = waitlist.entries.find(
    (e) => !e.event.occurrenceId || e.event.occurrenceId === options?.occurrenceId,
  );
  const [joining, setJoining] = useState(false);
  const [askingReminder, setAskingReminder] = useState(false);
  const [reminding, setReminding] = useState(false);
  const refreshWaitlist = waitlist.refresh;

  async function remind() {
    setReminding(true);
    try {
      const { data, error } = await api.POST("/v1/me/event-reminders", {
        body: { organizerSlug: organizer, eventSlug: slug },
      });
      if (data) {
        setAskingReminder(false);
        toast.show(t("event-waitlist.reminded"));
      } else {
        // On sale now, say: the page shows the tickets as they are.
        if (isProblem(error) && error.code === "CONFLICT") refresh();
        toast.show(t("error.generic"));
      }
      refreshWaitlist();
    } catch {
      toast.show(t("error.offline"));
    } finally {
      setReminding(false);
    }
  }

  async function cancelReminder(id: string) {
    setReminding(true);
    try {
      const { response } = await api.DELETE("/v1/me/event-reminders/{reminderId}", {
        params: { path: { reminderId: id } },
      });
      toast.show(t(response.ok ? "event-waitlist.remind.cancelled" : "error.generic"));
      refreshWaitlist();
    } catch {
      toast.show(t("error.offline"));
    } finally {
      setReminding(false);
    }
  }

  const when = startsAt ? eventWhen({ startsAt, timezone: zone }, display) : null;
  // The band and the bar say the day without the year ("Saturday, December 26 · Saturday, Tahsas 17").
  const shortDate = startsAt
    ? formatDualDate(startsAt, { ...display, timeZone: zone }, { weekday: true, year: false })
    : null;
  const doors = event.schedule?.doorsOpenAt
    ? formatDualTime(event.schedule.doorsOpenAt, { ...display, timeZone: zone }).primary
    : null;
  // The organizer's track record: events held, and the average of all their reviews once there are enough (the API decides).
  const org = event.organizer;
  const organizerStats = [
    org.pastEvents ? t("event.organizer.pastEvents", { count: org.pastEvents }) : "",
    org.rating !== undefined && org.ratingCount
      ? `★ ${org.rating.toFixed(1)} (${org.ratingCount})`
      : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const place = event.place;
  const directions = directionsUrl(
    place,
    Platform.OS === "ios" ? "ios" : Platform.OS === "android" ? "android" : "other",
  );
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

  // The way forward is waiting for tickets (join, or see the place) or being reminded: that is the one primary action.
  const waitsFirst =
    (shown === "soldOut" && canWait) || (shown === "notYet" && remindable && !waitlist.reminder);
  const explore = (
    <Button
      block
      variant={
        waitsFirst || (mine && (sale === "cancelled" || sale === "postponed"))
          ? "secondary"
          : "primary"
      }
      label={t("tickets.state.cancelled.explore")}
      onPress={() => router.push("/")}
    />
  );
  // The cheapest ticket type that can be bought, all in, for the bar ("From Br 500").
  const buyable = (items ?? []).filter((o) => o.state === "ON_SALE" && o.left !== 0);
  const cheapest = buyable.reduce<number | null>((low, o) => {
    const each = o.pricing === "FREE" ? 0 : (tickets.allIn[o.id]?.totalMinor ?? o.priceMinor);
    return low === null || each < low ? each : low;
  }, null);
  const fromText =
    cheapest === null
      ? ""
      : cheapest === 0
        ? t("event.ticket.free")
        : t("event.from", { price: price(cheapest, buyable[0]!.currency, language) });
  // The bar: buy when it is selling, otherwise a way out. A postponed event's holder has the choice in the notice.
  let bar: ReactNode = null;
  if (sale === "open") {
    if (options && items && items.length > 0)
      bar = (
        <StickyActionBar
          price={fromText || undefined}
          summary={[t("event.fromSummary"), shortDate?.primary].filter(Boolean).join(" · ")}
          label={t("tickets.bar.get")}
          onPress={() => setChoosing(true)}
        />
      );
  } else if (sale === "postponed" && mine) {
    bar = null;
  } else if (shown === "soldOut" && canWait) {
    bar = (
      <BarShell>
        {myEntry ? (
          <Button
            block
            label={t("event-waitlist.view")}
            onPress={() => router.push(`/event-waitlist/${myEntry.id}` as Href)}
          />
        ) : (
          <Button block label={t("event-waitlist.join")} onPress={() => setJoining(true)} />
        )}
        {explore}
      </BarShell>
    );
  } else if (shown === "notYet" && remindable && !waitlist.reminder) {
    bar = (
      <BarShell>
        <Button
          block
          label={t("event-waitlist.remind")}
          loading={reminding}
          onPress={() => (signedIn === true ? void remind() : setAskingReminder(true))}
        />
        {explore}
      </BarShell>
    );
  } else if (sale === "cancelled" && holdings[0]) {
    bar = (
      <BarShell>
        <Button
          block
          label={t("tickets.state.cancelled.track")}
          onPress={() => router.push(`/event-order/${holdings[0]!.id}` as Href)}
        />
        {explore}
      </BarShell>
    );
  } else {
    bar = <BarShell>{explore}</BarShell>;
  }

  const hasList = sells && items && items.length > 0;

  const heroHeight = Math.min(width, layout.maxContentWidth) * 0.62;
  const gutter = { paddingHorizontal: layout.gutter };
  const cover = event.coverVariants.w960 ?? event.coverUrl;
  const coverAlt = pick(event.coverAltText, language);

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <Stack.Screen options={{ headerShown: false }} />
      <ScrollView
        contentInsetAdjustmentBehavior="never"
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingBottom: layout.sectionGap }}
      >
        <View style={{ alignSelf: "center", width: "100%", maxWidth: layout.maxContentWidth }}>
          <View>
            {cover ? (
              <Image
                source={{ uri: cover }}
                // The organizer's description of the picture, when there is one; a picture without it is decoration.
                accessible={!!coverAlt}
                accessibilityLabel={coverAlt || undefined}
                contentFit="cover"
                style={{ width: "100%", height: heroHeight, backgroundColor: colors.surface }}
              />
            ) : (
              <View
                accessible={false}
                style={{
                  width: "100%",
                  height: heroHeight,
                  backgroundColor: colors.surface,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Text role="title2" tone="muted">
                  {title.slice(0, 1)}
                </Text>
              </View>
            )}
            <View
              style={{
                position: "absolute",
                top: insets.top + space[2],
                start: layout.gutter,
                end: layout.gutter,
                flexDirection: "row",
                alignItems: "center",
                gap: space[2],
              }}
            >
              <IconButton
                icon="back"
                label={t("booking.back")}
                onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))}
              />
              <View style={{ flex: 1 }} />
              <IconButton icon="share" label={t("eventPage.share")} onPress={share} />
              <IconButton
                icon={saved.saved ? "heartFilled" : "heart"}
                label={`${saved.saved ? t("save.remove") : t("save.add")}: ${title}`}
                onPress={saved.toggle}
              />
            </View>
          </View>

          <GradientBand>
            <View style={{ gap: space[2] }}>
              {shortDate ? (
                <Text role="label" tone="onGradient">
                  {shortDate.primary} · {shortDate.secondary}
                </Text>
              ) : null}
              <Text role="headline" tone="onGradient" accessibilityRole="header">
                {title}
              </Text>
            </View>
            {when ? (
              <View style={{ flexDirection: "row", gap: space[3], alignItems: "flex-start" }}>
                <Icon name="clock" tone="onGradient" />
                <View style={{ flex: 1, gap: space[0.5] }}>
                  {cancelled ? (
                    <Text role="bodyStrong" tone="onGradient">
                      {t("eventPage.cancelled")}
                    </Text>
                  ) : (
                    <>
                      <Text role="bodyStrong" tone="onGradient">
                        {when.time.primary}
                      </Text>
                      <Text role="label" tone="onGradient">
                        {when.time.secondary}
                        {doors ? ` · ${t("event.doors", { time: doors })}` : ""}
                      </Text>
                    </>
                  )}
                </View>
              </View>
            ) : null}
            {place ? (
              <View style={{ flexDirection: "row", gap: space[3], alignItems: "flex-start" }}>
                <Icon name="pin" tone="onGradient" />
                <View style={{ flex: 1, gap: space[0.5] }}>
                  <Text role="bodyStrong" tone="onGradient">
                    {place.name}
                  </Text>
                  {where ? (
                    <Text role="label" tone="onGradient">
                      {where}
                    </Text>
                  ) : null}
                </View>
              </View>
            ) : event.format !== "IN_PERSON" ? (
              <View style={{ flexDirection: "row", gap: space[3], alignItems: "flex-start" }}>
                <Icon name="globe" tone="onGradient" />
                <Text role="bodyStrong" tone="onGradient" style={{ flex: 1 }}>
                  {event.onlineProvider
                    ? t("event.onlineVia", { provider: event.onlineProvider })
                    : t("event.online")}
                </Text>
              </View>
            ) : null}
            <View style={{ flexDirection: "row", alignItems: "center", gap: space[3] }}>
              <View style={{ flex: 1, gap: space[0.5] }}>
                <Text role="bodyStrong" tone="onGradient" lines={1}>
                  {event.organizer.name}
                </Text>
                <Text role="label" tone="onGradient" lines={1}>
                  {[
                    pick(event.category, language),
                    event.rating !== undefined && event.ratingCount
                      ? `★ ${event.rating.toFixed(1)} (${event.ratingCount})`
                      : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
                {organizerStats ? (
                  <Text role="label" tone="onGradient" lines={1}>
                    {organizerStats}
                  </Text>
                ) : null}
              </View>
              <Button
                variant="secondary"
                size="sm"
                label={following.isFollowing(organizer) ? t("follow.following") : t("follow.add")}
                onPress={() => following.toggle(organizer)}
              />
            </View>
          </GradientBand>

          <View style={{ ...gutter, gap: layout.sectionGap, paddingTop: layout.sectionGap }}>
            <EventStateBanner
              state={shown}
              timezone={zone}
              salesAt={salesAt}
              newStartsAt={startsAt}
              yours={mine}
              refundOpen={askable.length > 0}
              body={
                shown === "soldOut" && canWait && !myEntry
                  ? t("event-waitlist.soldOut.body")
                  : shown === "notYet" && remindable && !waitlist.reminder
                    ? t("event-waitlist.remind.body")
                    : undefined
              }
            >
              {shown === "soldOut" && canWait && myEntry ? (
                <Text role="bodyStrong">{waitlistLine(myEntry)}</Text>
              ) : null}
              {shown === "notYet" && remindable && waitlist.reminder ? (
                <View style={{ gap: space[2], alignItems: "flex-start" }}>
                  <Text role="bodyStrong">{t("event-waitlist.reminded")}</Text>
                  <Button
                    flush
                    variant="tertiary"
                    label={t("event-waitlist.remind.cancel")}
                    loading={reminding}
                    onPress={() => void cancelReminder(waitlist.reminder!.id)}
                  />
                </View>
              ) : null}
              {shown === "postponed" && mine
                ? askable.map((o) => (
                    <View key={o.id} style={{ gap: space[2] }}>
                      {askable.length > 1 ? (
                        <Text role="label" tone="muted">
                          {t("eventPage.order", { number: o.number })}
                        </Text>
                      ) : null}
                      <PostponedChoice orderId={o.id} />
                    </View>
                  ))
                : null}
            </EventStateBanner>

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
                    readOnly
                    options={items}
                    selection={selection}
                    onChange={setChosen}
                    allIn={tickets.allIn}
                    maxPerOrder={event.settings.maxTicketsPerOrder}
                    timezone={zone}
                    sourceLanguage={event.sourceLanguage}
                    disabled
                  />
                )}
                {sale === "open" && canWait ? (
                  <View style={{ gap: space[1], alignItems: "flex-start" }}>
                    {myEntry ? (
                      <Text role="label" tone="muted">
                        {waitlistLine(myEntry)}
                      </Text>
                    ) : null}
                    <Button
                      flush
                      variant="tertiary"
                      label={myEntry ? t("event-waitlist.view") : t("event-waitlist.join")}
                      onPress={() =>
                        myEntry
                          ? router.push(`/event-waitlist/${myEntry.id}` as Href)
                          : setJoining(true)
                      }
                    />
                  </View>
                ) : null}
              </Section>
            ) : null}

            <EventDetails event={event} description={about} />

            {place ? (
              <Section title={t("event.where")}>
                <EventMapCard
                  name={place.name}
                  where={where}
                  pin={
                    place.latitude !== undefined && place.longitude !== undefined
                      ? { latitude: place.latitude, longitude: place.longitude }
                      : null
                  }
                  directions={directions}
                />
              </Section>
            ) : null}

            {showReviews(event.status, event.ratingCount) ? (
              <EventReviewsList
                organizerSlug={organizer}
                eventSlug={slug}
                organizerName={event.organizer.name}
              />
            ) : null}
          </View>
        </View>
      </ScrollView>
      {bar}
      {options && items && items.length > 0 ? (
        <ChooseTicketsSheet
          visible={choosing}
          onClose={() => setChoosing(false)}
          when={
            shortDate && when
              ? {
                  primary: `${shortDate.primary} · ${when.time.primary}`,
                  secondary: `${shortDate.secondary} · ${when.time.secondary}`,
                }
              : null
          }
          options={items}
          selection={selection}
          onChange={setChosen}
          allIn={tickets.allIn}
          maxPerOrder={event.settings.maxTicketsPerOrder}
          timezone={zone}
          sourceLanguage={event.sourceLanguage}
          unlock={tickets.unlock}
          onContinue={() => {
            setChoosing(false);
            router.push(
              checkoutHref({
                organizer,
                event: slug,
                selection,
                occurrenceId: options.occurrenceId,
                accessCode: tickets.accessCode,
              }) as Href,
            );
          }}
        />
      ) : null}
      {options && canWait ? (
        <JoinWaitlistSheet
          visible={joining}
          onClose={() => setJoining(false)}
          organizer={organizer}
          event={slug}
          occurrenceId={options.occurrenceId}
          options={items ?? []}
          maxPerOrder={event.settings.maxTicketsPerOrder}
          sourceLanguage={event.sourceLanguage}
          onJoined={(entry) => {
            setJoining(false);
            toast.show(
              t("event-waitlist.joined.body", {
                position: entry.position ?? 1,
                ticket: pick(entry.ticketTypeName, language),
              }),
            );
            refreshWaitlist();
          }}
          onChanged={refresh}
        />
      ) : null}
      {remindable ? (
        <BottomSheet
          visible={askingReminder}
          onClose={() => setAskingReminder(false)}
          title={t("event-waitlist.remind")}
          closeLabel={t("booking.close")}
          footer={
            signedIn === true ? (
              <Button
                block
                label={t("event-waitlist.remind")}
                loading={reminding}
                onPress={() => void remind()}
              />
            ) : undefined
          }
        >
          {signedIn === true ? (
            <Text role="body">{t("event-waitlist.remind.body")}</Text>
          ) : (
            <View style={{ gap: space[3] }}>
              <Text role="body">{t("event-waitlist.remind.signIn")}</Text>
              <SignInPanel askName />
            </View>
          )}
        </BottomSheet>
      ) : null}
    </View>
  );

  /** "You're on the waitlist · number 3", or that tickets are held for the person. */
  function waitlistLine(entry: NonNullable<typeof myEntry>): string {
    if (entry.status === "OFFERED") return t("event-waitlist.status.OFFERED");
    return entry.position
      ? t("event-waitlist.onIt", { position: entry.position })
      : t("event-waitlist.onItPlain");
  }
}

/** A footer for the states where the way forward is not buying (sold out, cancelled): one or two full-width actions. */
function BarShell({ children }: { children: ReactNode }) {
  const { colors } = useApp();
  return (
    <SafeAreaView
      edges={["bottom"]}
      style={{
        backgroundColor: colors.surfaceRaised,
        paddingHorizontal: layout.gutter,
        paddingTop: space[3],
        paddingBottom: space[3],
        gap: space[2],
      }}
    >
      {children}
    </SafeAreaView>
  );
}
