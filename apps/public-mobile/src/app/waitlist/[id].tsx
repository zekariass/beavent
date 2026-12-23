import type { Schemas } from "@beavent/api-client";
import { defaultDisplayPreferences, formatDualDate, formatDualTime } from "@beavent/calendar";
import {
  Banner,
  BottomSheet,
  Button,
  EmptyState,
  Screen,
  SignInPanel,
  SkeletonRows,
  Text,
  useApp,
  useToast,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { calendarLanguage, pick, waitlistWhen } from "@beavent/venue";
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";

import { clock, useCountdown } from "@/hooks/use-countdown";

type Entry = Schemas["WaitlistEntry"];
type Load = Entry | "error" | "offline" | "gone" | null;

/**
 * A waitlist entry in the app (S-15): the offer with its held time and a countdown ("Book this time" while it is held,
 * the expired state when it runs out, "Not this time"), or what the person waits for and "Leave the waitlist" with a
 * confirmation. States: loading, error with retry, offline, not found, signed out, left, booked.
 */
export default function WaitlistEntryScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { api, t, language, signedIn } = useApp();
  const router = useRouter();
  const toast = useToast();
  const [entry, setEntry] = useState<Load>(null);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [left, setLeft] = useState(false);

  useFocusEffect(
    useCallback(() => {
      void attempt; // asking again after an answer, a lapsed offer or a retry is the point of this dependency
      if (signedIn !== true) return;
      let cancelled = false;
      api
        .GET("/v1/me/waitlist/{entryId}", { params: { path: { entryId: id! } } })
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
  // The time is held for a few minutes; when it runs out the offer goes to the next person.
  const secondsLeft = useCountdown(loaded?.offer?.expiresAt);
  const lapsed = loaded?.offer != null && secondsLeft === 0;
  const offerId = loaded?.offer?.id;
  useEffect(() => {
    if (!lapsed) return;
    // Ask again a moment after the time ran out: the entry shows whether it went back to waiting.
    const timer = setTimeout(() => setAttempt((n) => n + 1), 2000);
    return () => clearTimeout(timer);
  }, [lapsed, offerId]);

  const header = <Stack.Screen options={{ title: t("waitlist.section") }} />;
  const retry = () => {
    setEntry(null);
    setAttempt((n) => n + 1);
  };

  if (signedIn === false)
    return (
      <Screen edges={[]}>
        {header}
        <Text role="body">{t("waitlist.signedOut")}</Text>
        <SignInPanel />
      </Screen>
    );
  if (left)
    return (
      <Screen edges={[]}>
        {header}
        <Banner tone="success">{t("waitlist.left")}</Banner>
        <Button block label={t("waitlist.back")} onPress={() => router.replace("/bookings")} />
      </Screen>
    );
  if (entry === "error" || entry === "offline" || entry === "gone")
    return (
      <Screen edges={[]}>
        {header}
        <EmptyState
          title={entry === "gone" ? t("waitlist.gone") : t("error.generic")}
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

  const prefs = defaultDisplayPreferences(calendarLanguage(language), loaded.timezone);
  const offer = lapsed ? null : loaded.offer;
  const active = loaded.status === "WAITING" || loaded.status === "OFFERED";

  async function accept() {
    setBusy(true);
    setMessage(null);
    try {
      const { data, error } = await api.POST("/v1/me/waitlist/{entryId}/accept", {
        params: { path: { entryId: id! } },
      });
      if (data) router.replace(`/appointment/${data.appointmentId}`);
      else if (error && "code" in error && error.code === "HOLD_EXPIRED") {
        setMessage(t("waitlist.expired"));
        setAttempt((n) => n + 1);
      } else setMessage(t("booking.error"));
    } catch {
      setMessage(t("error.offline"));
    } finally {
      setBusy(false);
    }
  }

  async function answer(leave: boolean) {
    setBusy(true);
    setMessage(null);
    try {
      const { response } = leave
        ? await api.DELETE("/v1/me/waitlist/{entryId}", { params: { path: { entryId: id! } } })
        : await api.POST("/v1/me/waitlist/{entryId}/decline", {
            params: { path: { entryId: id! } },
          });
      if (response.status !== 204) setMessage(t("booking.error"));
      else if (leave) {
        setLeaving(false);
        setLeft(true);
      } else {
        toast.show(t("waitlist.declined"));
        setAttempt((n) => n + 1);
      }
    } catch {
      setMessage(t("error.offline"));
    } finally {
      setBusy(false);
    }
  }

  const status =
    loaded.status === "CONVERTED"
      ? t("waitlist.status.CONVERTED")
      : loaded.status === "EXPIRED"
        ? t("waitlist.status.EXPIRED")
        : loaded.status === "CANCELLED"
          ? t("waitlist.left")
          : t("waitlist.waiting");

  return (
    <Screen edges={[]}>
      {header}
      {offer ? (
        <View style={{ gap: space[1] }}>
          <Text role="label" tone="primary">
            {t("waitlist.offerTitle")}
          </Text>
          <Text role="title1" accessibilityRole="header">
            {formatDualDate(offer.start, prefs, { weekday: true }).primary}
          </Text>
          <Text role="body">
            {formatDualTime(offer.start, prefs).primary}
            {offer.staffName ? ` · ${t("booking.review.with", { name: offer.staffName })}` : ""}
          </Text>
          <Text role="caption" tone="muted">
            {formatDualDate(offer.start, prefs, { weekday: true }).secondary} ·{" "}
            {formatDualTime(offer.start, prefs).secondary}
          </Text>
        </View>
      ) : (
        <Text role="title2" accessibilityRole="header">
          {status}
        </Text>
      )}
      {offer && secondsLeft != null ? (
        <Banner tone="info">{t("waitlist.heldFor", { time: clock(secondsLeft) })}</Banner>
      ) : null}
      {offer ? (
        <Text role="body" tone="muted">
          {t("waitlist.offerBody")}
        </Text>
      ) : null}
      {lapsed ? (
        <Banner tone="warning">
          {t("waitlist.expiredTitle")}. {t("waitlist.expired")}
        </Banner>
      ) : null}
      {message ? <Banner tone="warning">{message}</Banner> : null}
      <View style={{ gap: space[1] }}>
        <Text role="bodyStrong">
          {[pick(loaded.serviceName, language), pick(loaded.variantName ?? {}, language)]
            .filter(Boolean)
            .join(" · ")}
        </Text>
        <Text role="caption" tone="muted">
          {[loaded.place?.businessName, loaded.staffName].filter(Boolean).join(" · ")}
        </Text>
        <Text role="caption" tone="muted">
          {waitlistWhen(loaded.days, loaded.parts, language, t)}
        </Text>
      </View>
      {active && offer ? (
        <View style={{ gap: space[2] }}>
          <Button block label={t("waitlist.book")} loading={busy} onPress={accept} />
          <Button
            block
            variant="tertiary"
            label={t("waitlist.notThisTime")}
            disabled={busy}
            onPress={() => answer(false)}
          />
        </View>
      ) : null}
      {active ? (
        <View style={{ alignSelf: "flex-start" }}>
          <Button
            variant="tertiary"
            label={t("waitlist.leave")}
            disabled={busy}
            onPress={() => setLeaving(true)}
          />
        </View>
      ) : null}

      <BottomSheet
        visible={leaving}
        onClose={() => setLeaving(false)}
        title={t("waitlist.leaveTitle")}
        closeLabel={t("booking.close")}
        footer={
          <View style={{ gap: space[2] }}>
            <Button
              block
              variant="destructive"
              label={t("waitlist.leave")}
              loading={busy}
              onPress={() => answer(true)}
            />
            <Button
              block
              variant="secondary"
              label={t("waitlist.stay")}
              disabled={busy}
              onPress={() => setLeaving(false)}
            />
          </View>
        }
      >
        <View style={{ gap: space[3] }}>
          <Text role="body">{t("waitlist.leaveBody")}</Text>
          {message ? <Banner tone="danger">{message}</Banner> : null}
        </View>
      </BottomSheet>
    </Screen>
  );
}
