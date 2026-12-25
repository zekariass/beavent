import type { Schemas } from "@beavent/api-client";
import { formatDualTime } from "@beavent/calendar";
import {
  Banner,
  BottomSheet,
  Button,
  DualLine,
  EmptyState,
  Screen,
  SignInPanel,
  SkeletonRows,
  Text,
  useApp,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { pick } from "@beavent/venue";
import { Stack, useFocusEffect, useLocalSearchParams, useRouter, type Href } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";

import { clock, useCountdown } from "@/hooks/use-countdown";
import { checkoutHref } from "@/tickets/model.ts";
import { eventWhen } from "@/wallet/format.ts";

type Entry = Schemas["EventWaitlistEntry"];
type Load = Entry | "error" | "offline" | "gone" | null;

/** Where an event is held when its time zone is not given (the platform starts in Ethiopia). */
const DEFAULT_ZONE = "Africa/Addis_Ababa";

/**
 * A place on an event's waitlist (opened from Bookings, the inbox, a push or the text message): what the person waits
 * for and their number in line, or the tickets held for them with a countdown, "Buy tickets" (the checkout buys them
 * from the offer) and "Let them go". Leaving asks first. Ended places say why (bought, ran out, closed by the
 * organizer) with the way back to the event. States: loading, error with retry, offline, not found, signed out, left.
 */
export default function EventWaitlistScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { api, t, language, signedIn, display } = useApp();
  const router = useRouter();
  const [entry, setEntry] = useState<Load>(null);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [left, setLeft] = useState(false);

  useFocusEffect(
    useCallback(() => {
      void attempt; // asking again after a lapsed offer or a retry is the point of this dependency
      if (signedIn !== true) return;
      let cancelled = false;
      api
        .GET("/v1/me/event-waitlist/{entryId}", { params: { path: { entryId: id! } } })
        .then(({ data, response }) => {
          if (!cancelled) setEntry(data ?? (response.status === 404 ? "gone" : "error"));
        })
        .catch(
          () => !cancelled && setEntry((was) => (was && typeof was === "object" ? was : "offline")),
        );
      return () => {
        cancelled = true;
      };
    }, [api, id, attempt, signedIn]),
  );

  const loaded = typeof entry === "object" && entry ? entry : null;
  const open =
    loaded?.status === "OFFERED" && loaded.offer?.status === "OPEN" ? loaded.offer : null;
  // The tickets are held for a short time; when it runs out they go to the next person.
  const secondsLeft = useCountdown(open?.expiresAt);
  const lapsed = open !== null && secondsLeft === 0;
  const offerId = open?.id;
  useEffect(() => {
    if (!lapsed) return;
    // Ask again a moment after the time ran out: the place shows that the offer went on.
    const timer = setTimeout(() => setAttempt((n) => n + 1), 2000);
    return () => clearTimeout(timer);
  }, [lapsed, offerId]);

  const header = <Stack.Screen options={{ title: t("event-waitlist.title") }} />;
  const retry = () => {
    setEntry(null);
    setAttempt((n) => n + 1);
  };

  if (signedIn === false)
    return (
      <Screen edges={[]}>
        {header}
        <Text role="body">{t("event-waitlist.signedOut")}</Text>
        <SignInPanel askName />
      </Screen>
    );
  if (left)
    return (
      <Screen edges={[]}>
        {header}
        <Banner tone="success">{t("event-waitlist.left")}</Banner>
        <Button block label={t("waitlist.back")} onPress={() => router.replace("/bookings")} />
      </Screen>
    );
  if (entry === "error" || entry === "offline" || entry === "gone")
    return (
      <Screen edges={[]}>
        {header}
        <EmptyState
          title={entry === "gone" ? t("event-waitlist.gone") : t("error.generic")}
          body={entry === "offline" ? t("error.offline") : undefined}
          action={entry === "gone" ? undefined : { label: t("action.retry"), onPress: retry }}
        />
      </Screen>
    );
  if (!loaded)
    return (
      <Screen edges={[]}>
        {header}
        <SkeletonRows count={4} />
      </Screen>
    );

  const ev = loaded.event;
  const zone = ev.timezone ?? DEFAULT_ZONE;
  const when = ev.startsAt ? eventWhen({ startsAt: ev.startsAt, timezone: zone }, display) : null;
  const ticket = pick(loaded.ticketTypeName, language);
  const offer = lapsed ? null : open;
  const active = loaded.status === "WAITING" || loaded.status === "OFFERED";
  const eventHref = `/e/${ev.organizerSlug}/${ev.eventSlug}` as Href;
  // Held until a time a few minutes away: the clock in both systems is enough (DD7).
  const until = offer ? formatDualTime(offer.expiresAt, { ...display, timeZone: zone }) : null;

  async function leave() {
    setBusy(true);
    setMessage(null);
    try {
      const { response } = await api.DELETE("/v1/me/event-waitlist/{entryId}", {
        params: { path: { entryId: id! } },
      });
      if (response.status === 204) {
        setLeaving(false);
        setLeft(true);
      } else setMessage(t("error.generic"));
    } catch {
      setMessage(t("error.offline"));
    } finally {
      setBusy(false);
    }
  }

  // Why the place ended, in one line.
  const ended =
    loaded.closedReason === "WAITLIST_CLOSED" ||
    loaded.closedReason === "OFFER_EXPIRED" ||
    loaded.closedReason === "SALES_ENDED"
      ? t(`event-waitlist.closed.${loaded.closedReason}`)
      : loaded.status === "CONVERTED" ||
          loaded.status === "EXPIRED" ||
          loaded.status === "CANCELLED"
        ? t(`event-waitlist.status.${loaded.status}`)
        : null;
  // After an offer ran out, or after leaving, the person can wait again (at the end of the line).
  const canJoinAgain =
    !active && (loaded.closedReason === "OFFER_EXPIRED" || loaded.closedReason === "LEFT");

  return (
    <Screen edges={[]}>
      {header}
      <View style={{ gap: space[1] }}>
        {offer ? (
          <Text role="label" tone="primary">
            {t("event-waitlist.offer.title")}
          </Text>
        ) : null}
        <Text role="title1" accessibilityRole="header">
          {ev.title}
        </Text>
        {when ? (
          <>
            <DualLine value={when.date} />
            <DualLine value={when.time} />
          </>
        ) : null}
        <Text role="caption" tone="muted">
          {ev.organizerName}
        </Text>
      </View>

      <View style={{ gap: space[1] }}>
        <Text role="bodyStrong">
          {t("event-waitlist.wanted", { count: offer ? offer.quantity : loaded.quantity, ticket })}
        </Text>
        <Text role="body" tone="muted">
          {active
            ? offer
              ? t("event-waitlist.status.OFFERED")
              : loaded.position
                ? `${t("event-waitlist.status.WAITING")} · ${t("event-waitlist.position", { position: loaded.position })}`
                : t("event-waitlist.status.WAITING")
            : ended}
        </Text>
      </View>

      {offer && secondsLeft != null ? (
        <Banner tone="info" icon="clock">
          {t("event-waitlist.offer.heldFor", { time: clock(secondsLeft) })}
        </Banner>
      ) : null}
      {offer && until ? (
        <View style={{ gap: space[1] }}>
          <Text role="body">{t("event-waitlist.offer.body", { count: offer.quantity })}</Text>
          <Text role="caption" tone="muted">
            {t("event-waitlist.offer.heldUntil", {
              time: `${until.primary} (${until.secondary})`,
            })}
          </Text>
        </View>
      ) : null}
      {lapsed ? <Banner tone="warning">{t("event-waitlist.offer.expired")}</Banner> : null}
      {message ? <Banner tone="warning">{message}</Banner> : null}

      {offer && ev.occurrenceId ? (
        <View style={{ gap: space[2] }}>
          <Button
            block
            label={t("event-waitlist.offer.buy")}
            onPress={() =>
              router.push(
                checkoutHref({
                  organizer: ev.organizerSlug,
                  event: ev.eventSlug,
                  selection: { [loaded.ticketTypeId]: offer.quantity },
                  occurrenceId: ev.occurrenceId,
                  waitlistEntryId: loaded.id,
                }) as Href,
              )
            }
          />
          <Button
            block
            variant="tertiary"
            label={t("event-waitlist.offer.letGo")}
            disabled={busy}
            onPress={() => setLeaving(true)}
          />
        </View>
      ) : active ? (
        <View style={{ gap: space[2], alignItems: "flex-start" }}>
          <Button
            flush
            variant="tertiary"
            label={t("event-waitlist.seeEvent")}
            onPress={() => router.push(eventHref)}
          />
          <Button
            flush
            variant="tertiary"
            label={t("event-waitlist.leave")}
            disabled={busy}
            onPress={() => setLeaving(true)}
          />
        </View>
      ) : (
        <Button
          block
          label={canJoinAgain ? t("event-waitlist.joinAgain") : t("event-waitlist.seeEvent")}
          onPress={() => router.push(eventHref)}
        />
      )}

      <BottomSheet
        visible={leaving}
        onClose={() => setLeaving(false)}
        title={t("event-waitlist.leaveTitle")}
        closeLabel={t("booking.close")}
        footer={
          <View style={{ gap: space[2] }}>
            <Button
              block
              variant="destructive"
              label={offer ? t("event-waitlist.offer.letGo") : t("event-waitlist.leave")}
              loading={busy}
              onPress={() => void leave()}
            />
            <Button
              block
              variant="secondary"
              label={t("event-waitlist.stay")}
              disabled={busy}
              onPress={() => setLeaving(false)}
            />
          </View>
        }
      >
        <View style={{ gap: space[3] }}>
          <Text role="body">{t("event-waitlist.leaveBody")}</Text>
          {offer ? <Text role="body">{t("event-waitlist.leaveOfferBody")}</Text> : null}
          {message ? <Banner tone="danger">{message}</Banner> : null}
        </View>
      </BottomSheet>
    </Screen>
  );
}
