import { localized } from "@beavent/i18n";
import {
  Banner,
  Button,
  DualLine,
  EmptyState,
  Screen,
  SkeletonRows,
  Text,
  useApp,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";

import { walletStore } from "@/wallet/kv.ts";
import { eventWhen, momentText } from "@/wallet/format.ts";
import { outcome } from "@/wallet/api.ts";
import type { TicketTransfer } from "@/wallet/model.ts";

type View_ =
  | { kind: "loading" }
  | { kind: "missing" }
  | { kind: "error" }
  | { kind: "offer"; transfer: TicketTransfer }
  | { kind: "declined" };

/**
 * A ticket someone offered to this person (E-13, recipient side), opened from Bookings. The offer names this account, so
 * no link code is needed. Accepting moves the ticket to the person with a new code (kept on the phone at once, so it opens
 * with no connection); declining leaves it with the sender. Every end state of an offer has its words.
 */
export default function TicketOfferScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, language, display, api, signedIn } = useApp();
  const router = useRouter();
  const [view, setView] = useState<View_>({ kind: "loading" });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<"offline" | "generic" | null>(null);
  const [attempt, setAttempt] = useState(0);
  const reload = () => {
    setView({ kind: "loading" });
    setAttempt((n) => n + 1);
  };

  const load = useCallback(() => {
    if (!signedIn) return;
    void attempt; // asking again is the point of this dependency
    let cancelled = false;
    void outcome(() =>
      api.GET("/v1/me/ticket-transfers/{transferId}", { params: { path: { transferId: id } } }),
    ).then((r) => {
      if (cancelled) return;
      if (r.ok) setView({ kind: "offer", transfer: r.value });
      else
        setView({ kind: r.kind === "notFound" || r.kind === "unauthorized" ? "missing" : "error" });
    });
    return () => {
      cancelled = true;
    };
  }, [api, id, signedIn, attempt]);
  useFocusEffect(load);

  const header = <Stack.Screen options={{ title: t("wallet.offer.title") }} />;
  const toTickets = () => (router.canGoBack() ? router.back() : router.replace("/bookings"));

  if (signedIn === false) {
    return (
      <Screen edges={[]}>
        {header}
        <EmptyState
          title={t("events.transfer.offer.signIn")}
          action={{
            label: t("nav.signIn"),
            variant: "primary",
            onPress: () => router.push("/sign-in"),
          }}
        />
      </Screen>
    );
  }
  if (view.kind === "loading")
    return (
      <Screen edges={[]}>
        {header}
        <SkeletonRows count={3} />
      </Screen>
    );
  if (view.kind === "missing" || view.kind === "error")
    return (
      <Screen edges={[]}>
        {header}
        <EmptyState
          title={t(
            view.kind === "missing"
              ? "events.transfer.unreachable.title"
              : "events.tickets.loadError.title",
          )}
          body={t(
            view.kind === "missing"
              ? "events.transfer.unreachable.body"
              : "events.tickets.loadError.body",
          )}
          action={{
            label: view.kind === "error" ? t("action.retry") : t("events.ticket.back"),
            onPress: view.kind === "error" ? reload : toTickets,
          }}
        />
      </Screen>
    );
  if (view.kind === "declined")
    return (
      <Screen edges={[]}>
        {header}
        <EmptyState
          title={t("events.transfer.declined.title")}
          body={t("events.transfer.declined.body")}
          action={{ label: t("events.ticket.back"), onPress: toTickets }}
        />
      </Screen>
    );

  const o = view.transfer;
  const when = eventWhen(o.event, display);
  const summary = (
    <View style={{ gap: space[2] }}>
      <Text role="title2">{o.event.title}</Text>
      <DualLine value={when.date} />
      <DualLine value={when.time} />
      <Text role="body" tone="muted">
        {localized(o.ticketType.name, language)}
      </Text>
    </View>
  );

  if (o.status !== "PENDING") {
    const known = ["EXPIRED", "CANCELLED", "ACCEPTED", "DECLINED"].includes(o.status)
      ? (o.status as "EXPIRED" | "CANCELLED" | "ACCEPTED" | "DECLINED")
      : "EXPIRED";
    return (
      <Screen edges={[]}>
        {header}
        <EmptyState
          title={t(`events.transfer.state.${known}.title`)}
          body={t(`events.transfer.state.${known}.body`)}
          action={{ label: t("events.ticket.back"), onPress: toTickets }}
        />
        {summary}
      </Screen>
    );
  }

  async function answer(accept: boolean) {
    setBusy(true);
    setFailed(null);
    try {
      if (accept) {
        const { data, response } = await api.POST("/v1/me/ticket-transfers/{transferId}/accept", {
          params: { path: { transferId: id } },
          body: {},
        });
        if (data) {
          // The answer carries the new code: keep it on the phone before showing the ticket.
          const { qrSecret, ...ticket } = data;
          await walletStore
            .saveOne(
              { ticket, ...(qrSecret ? { qrSecret } : {}), checkedAt: Date.now() },
              Date.now(),
            )
            .catch(() => undefined);
          router.replace(`/ticket/${data.id}`);
          return;
        }
        // It ended while the screen was open (409): show what it is now.
        if (response.status === 409 || response.status === 404) reload();
        else setFailed("generic");
      } else {
        const { data } = await api.POST("/v1/me/ticket-transfers/{transferId}/decline", {
          params: { path: { transferId: id } },
          body: {},
        });
        if (data) setView({ kind: "declined" });
        else setFailed("generic");
      }
    } catch {
      setFailed("offline");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen edges={[]}>
      {header}
      <Text role="title1" accessibilityRole="header">
        {o.fromName
          ? t("events.transfer.offer.title", { name: o.fromName })
          : t("events.transfer.offer.titleSomeone")}
      </Text>
      {summary}
      {o.role === "RECIPIENT" ? (
        <View style={{ gap: space[3] }}>
          <Text role="body" tone="muted">
            {t("events.transfer.offer.body")}
          </Text>
          <Text role="caption" tone="muted">
            {t("events.transfer.offer.until", { time: momentText(o.expiresAt, display) })}
          </Text>
          {failed ? (
            <Banner tone={failed === "offline" ? "info" : "danger"}>
              {failed === "offline"
                ? t("events.transfer.offline")
                : t("events.transfer.error.generic")}
            </Banner>
          ) : null}
          <Button
            block
            size="lg"
            label={t("events.transfer.accept")}
            loading={busy}
            onPress={() => void answer(true)}
          />
          <Button
            block
            variant="tertiary"
            label={t("events.transfer.decline")}
            disabled={busy}
            onPress={() => void answer(false)}
          />
        </View>
      ) : (
        <Text role="body" tone="muted">
          {t("events.transfer.yours")}
        </Text>
      )}
    </Screen>
  );
}
