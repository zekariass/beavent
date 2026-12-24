import { isProblem } from "@beavent/api-client";
import { localized } from "@beavent/i18n";
import {
  Banner,
  Button,
  Divider,
  DualLine,
  EmptyState,
  Icon,
  ListRow,
  Screen,
  Section,
  SkeletonRows,
  Text,
  useApp,
} from "@beavent/native";
import { radius, space } from "@beavent/ui";
import { price } from "@beavent/venue";
import { Stack, useFocusEffect, useLocalSearchParams, useRouter, type Href } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Linking, View } from "react-native";

import { PushPrompt } from "@/components/notifications/push-prompt";
import { EventStateBanner } from "@/components/tickets/event-state-banner";
import { PostponedChoice } from "@/components/tickets/postponed-choice";
import { useEventStanding } from "@/hooks/use-event-standing";
import { canAskPostponementRefund } from "@/tickets/event-page.ts";
import { StickyBar } from "@/components/tickets/sticky-bar";
import { feeLines, holdClock, orderPhase, type EventOrder } from "@/tickets/model.ts";
import { eventWhen } from "@/wallet/format.ts";
import { stateKey } from "@/wallet/model.ts";
import { useWallet } from "@/wallet/use-wallet.ts";

/** How often the order asks the server while it waits for the payment (the person pays on the provider's page). */
const CHECK_EVERY_MS = 4000;

/**
 * A ticket order after checkout (frames B11 and ST7, in the ticket's words): waiting for the payment with the time the
 * tickets are held, confirmed with the tickets, payment failed or the hold over (try again or choose again), cancelled.
 * Everything shown comes from Beavent's answer, never from the provider's redirect.
 */
export default function EventOrderScreen() {
  const { id, paymentError } = useLocalSearchParams<{ id: string; paymentError?: string }>();
  const { api, t, language, display, signedIn, colors } = useApp();
  const router = useRouter();
  const wallet = useWallet();
  const [order, setOrder] = useState<EventOrder | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error" | "offline" | "gone">("loading");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(
    paymentError ? t("events.checkout.error.paymentStart") : null,
  );
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async () => {
    try {
      const { data, response } = await api.GET("/v1/me/event-orders/{orderId}", {
        params: { path: { orderId: id! } },
      });
      if (data) {
        setOrder(data);
        setState("ready");
      } else setState(response.status === 404 ? "gone" : "error");
    } catch {
      setState("offline");
    }
  }, [api, id]);

  useFocusEffect(
    useCallback(() => {
      if (signedIn) void load();
    }, [load, signedIn]),
  );

  const phase = order ? orderPhase(order) : null;
  const pending = phase === "pay";
  // The order carries the date it was bought for: whether the event moved or was cancelled since is asked of the event.
  const standing = useEventStanding(
    order?.event?.organizerSlug,
    order?.event?.eventSlug,
    phase === "confirmed",
    order?.status,
  );

  // While the payment is open: ask now and then (the page the person pays on is outside the app), and tick the clock.
  useFocusEffect(
    useCallback(() => {
      if (!pending) return;
      const clock = setInterval(() => setNow(Date.now()), 1000);
      const ask = setInterval(() => {
        api
          .POST("/v1/me/event-orders/{orderId}/payment/check", {
            params: { path: { orderId: id! } },
          })
          .then(({ data }) => data && setOrder(data))
          .catch(() => undefined);
      }, CHECK_EVERY_MS);
      return () => {
        clearInterval(clock);
        clearInterval(ask);
      };
    }, [api, id, pending]),
  );

  // Once confirmed, the wallet is refreshed so the tickets are on this phone (and open with no connection).
  const confirmed = phase === "confirmed";
  const refreshWallet = wallet.refresh;
  useEffect(() => {
    if (confirmed) refreshWallet();
  }, [confirmed, refreshWallet]);

  const header = <Stack.Screen options={{ title: t("tickets.order.title") }} />;

  if (signedIn === false)
    return (
      <Screen edges={[]}>
        {header}
        <EmptyState
          title={t("events.order.signIn")}
          action={{
            label: t("nav.signIn"),
            variant: "primary",
            onPress: () => router.push("/sign-in"),
          }}
        />
      </Screen>
    );
  if (state === "gone")
    return (
      <Screen edges={[]}>
        {header}
        <EmptyState
          title={t("events.order.unreachable.title")}
          body={t("events.order.unreachable.body")}
          action={{ label: t("events.ticket.back"), onPress: () => router.replace("/bookings") }}
        />
      </Screen>
    );
  if (!order)
    return (
      <Screen edges={[]}>
        {header}
        {state === "loading" ? (
          <SkeletonRows count={4} />
        ) : (
          <EmptyState
            title={t("events.order.loadError.title")}
            body={t(state === "offline" ? "events.order.offline" : "events.order.loadError.body")}
            action={{
              label: t("action.retry"),
              onPress: () => {
                setState("loading");
                void load();
              },
            }}
          />
        )}
      </Screen>
    );

  const money = (minor: number) => price(minor, order.currency, language);
  const dueNow = order.payment?.dueNowMinor ?? order.totalMinor;
  const expiresAt = order.payment?.expiresAt ?? order.expiresAt;
  const left = pending && expiresAt ? Date.parse(expiresAt) - now : null;
  const timeUp = left !== null && left <= 0;
  const event = order.event;
  const when = event ? eventWhen(event, display) : null;
  const mine = wallet.entries.filter((e) => e.ticket.orderId === order.id);
  const paid = (order.payment?.paidMinor ?? 0) > 0;
  const titleKey =
    phase === "pay"
      ? order.payment?.state === "AWAITING_PAYMENT" || order.payment === undefined
        ? "events.order.title.PENDING_PAYMENT"
        : "events.order.title.stillWaiting"
      : phase === "failed"
        ? "events.order.title.failed"
        : phase === "confirmed"
          ? "events.order.title.CONFIRMED"
          : phase === "expired"
            ? "events.order.title.EXPIRED"
            : "events.order.title.CANCELLED";
  const bodyKey =
    phase === "pay"
      ? "events.order.body.PENDING_PAYMENT"
      : phase === "failed"
        ? "events.order.body.failed"
        : phase === "confirmed"
          ? "events.order.body.CONFIRMED"
          : phase === "expired"
            ? "events.order.body.EXPIRED"
            : "events.order.body.CANCELLED";

  async function pay() {
    setBusy(true);
    setMessage(null);
    try {
      const { data, error } = await api.POST("/v1/me/event-orders/{orderId}/payment", {
        params: { path: { orderId: order!.id } },
        body: { language },
      });
      if (data?.redirectUrl) await Linking.openURL(data.redirectUrl).catch(() => undefined);
      else if (!data)
        setMessage(
          t(
            isProblem(error) && error.code === "PAYMENT_UNAVAILABLE"
              ? "events.checkout.error.payment"
              : "events.order.error",
          ),
        );
    } catch {
      setMessage(t("events.order.offline"));
    } finally {
      setBusy(false);
    }
  }

  async function checkAgain() {
    setBusy(true);
    setMessage(null);
    try {
      const { data } = await api.POST("/v1/me/event-orders/{orderId}/payment/check", {
        params: { path: { orderId: order!.id } },
      });
      if (data) setOrder(data);
      else setMessage(t("events.order.error"));
    } catch {
      setMessage(t("events.order.offline"));
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    setBusy(true);
    setMessage(null);
    try {
      const { data } = await api.POST("/v1/me/event-orders/{orderId}/cancel", {
        params: { path: { orderId: order!.id } },
      });
      if (data) {
        setOrder(data);
        setConfirmCancel(false);
      } else setMessage(t("events.order.error"));
    } catch {
      setMessage(t("events.order.offline"));
    } finally {
      setBusy(false);
    }
  }

  const toEvent = () =>
    event && router.push(`/e/${event.organizerSlug}/${event.eventSlug}` as Href);
  const canPay = (phase === "pay" || phase === "failed") && !timeUp && dueNow > 0;

  return (
    <View style={{ flex: 1 }}>
      <Screen edges={[]}>
        {header}
        <View style={{ gap: space[2] }}>
          <View
            style={{
              width: 56,
              height: 56,
              borderRadius: radius.full,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor:
                colors[
                  phase === "confirmed"
                    ? "successSubtle"
                    : phase === "pay"
                      ? "warningSubtle"
                      : phase === "failed"
                        ? "dangerSubtle"
                        : "surface"
                ],
            }}
          >
            <Icon
              name={
                phase === "confirmed"
                  ? "success"
                  : phase === "pay"
                    ? "timer"
                    : phase === "failed"
                      ? "error"
                      : "info"
              }
              size="lg"
              tone={
                phase === "confirmed"
                  ? "success"
                  : phase === "pay"
                    ? "warning"
                    : phase === "failed"
                      ? "danger"
                      : "textMuted"
              }
            />
          </View>
          <Text role="display" accessibilityRole="header" accessibilityLiveRegion="polite">
            {t(titleKey)}
          </Text>
          <Text role="body" tone="muted">
            {t(bodyKey)}
          </Text>
          <Text role="caption" tone="muted">
            {t("events.order.number", { number: order.number })}
          </Text>
        </View>

        {pending || phase === "failed" ? (
          left !== null && !timeUp ? (
            <Banner tone="warning">{t("tickets.order.heldFor", { time: holdClock(left) })}</Banner>
          ) : timeUp ? (
            <Banner tone="warning">{t("events.order.holdOver")}</Banner>
          ) : null
        ) : null}
        {message ? <Banner tone="danger">{message}</Banner> : null}
        {(phase === "cancelled" || phase === "expired") && paid ? (
          <Banner tone="info">{t("tickets.order.refundNote")}</Banner>
        ) : null}
        {phase === "confirmed" && event && standing && standing.state !== "open" ? (
          <EventStateBanner
            state={standing.state}
            timezone={event.timezone}
            newStartsAt={standing.newStartsAt}
            yours
            refundOpen={standing.refundOpen && canAskPostponementRefund(order)}
          >
            {standing.state === "postponed" &&
            standing.refundOpen &&
            canAskPostponementRefund(order) ? (
              <PostponedChoice orderId={order.id} onRefunded={() => void load()} />
            ) : null}
          </EventStateBanner>
        ) : null}

        {event ? (
          <View style={{ gap: space[1] }}>
            <Text role="title2" accessibilityRole="header">
              {event.title}
            </Text>
            {when ? (
              <>
                <DualLine value={when.date} />
                <DualLine value={when.time} />
              </>
            ) : null}
          </View>
        ) : null}

        {phase === "confirmed" ? (
          <Section title={t("tickets.order.tickets")}>
            {mine.length > 0 ? (
              <View style={{ marginHorizontal: -space[4] }}>
                {mine.map((e, k) => (
                  <View key={e.ticket.id}>
                    {k > 0 && <Divider />}
                    <ListRow
                      title={localized(e.ticket.ticketType.name, language)}
                      subtitle={`${e.ticket.serial} · ${t(stateKey(e.ticket, wallet.now))}`}
                      chevron
                      onPress={() => router.push(`/ticket/${e.ticket.id}`)}
                    />
                  </View>
                ))}
              </View>
            ) : wallet.settled && !wallet.refreshing ? (
              <Button
                variant="primary"
                label={t("events.order.viewTickets")}
                onPress={() => router.replace("/bookings")}
              />
            ) : (
              <SkeletonRows count={2} />
            )}
          </Section>
        ) : null}

        {phase === "confirmed" ? <PushPrompt prompt="notifications.phone.promptTickets" /> : null}

        {phase === "confirmed" && order.pickups.length > 0 ? (
          <Section title={t("events.order.pickup.title")}>
            {order.pickups.map((p) => (
              <View key={p.extraId} style={{ gap: space[1] }}>
                <Text role="body">
                  {p.quantity} × {localized(p.name, language)}
                </Text>
                <Text role="caption" tone="muted">
                  {localized(p.pickupNote, language) || t("events.order.pickup.default")}
                </Text>
              </View>
            ))}
            <Text role="caption" tone="muted">
              {t("events.order.pickup.bring")}
            </Text>
          </Section>
        ) : null}

        <View>
          {order.lines.map((l, k) => (
            <View key={`${l.type}-${l.ticketTypeId ?? l.extraId ?? k}`}>
              {k > 0 && <Divider inset={0} />}
              <View
                style={{
                  flexDirection: "row",
                  justifyContent: "space-between",
                  gap: space[4],
                  paddingVertical: space[3],
                }}
              >
                <Text
                  role="body"
                  tone={l.type === "TICKET" ? "default" : "muted"}
                  style={{ flex: 1 }}
                >
                  {l.type === "TICKET" || l.type === "EXTRA"
                    ? `${l.quantity} × ${l.description}`
                    : l.type === "BUYER_FEE"
                      ? t("events.order.fee")
                      : l.description}
                </Text>
                <Text role="body" tone={l.type === "TICKET" ? "default" : "muted"} numeric>
                  {l.totalMinor === 0 && l.type === "TICKET"
                    ? t("event.ticket.free")
                    : money(l.totalMinor)}
                </Text>
              </View>
            </View>
          ))}
          <Divider inset={0} />
          <View
            style={{
              flexDirection: "row",
              justifyContent: "space-between",
              paddingVertical: space[3],
            }}
          >
            <Text role="bodyStrong">{t("events.order.total")}</Text>
            <Text role="bodyStrong" numeric>
              {order.totalMinor === 0 ? t("event.ticket.free") : money(order.totalMinor)}
            </Text>
          </View>
          {feeLines(order).length > 0 ? (
            <Text role="caption" tone="muted">
              {t("events.checkout.allIn")}
            </Text>
          ) : null}
        </View>

        {pending ? (
          <View style={{ gap: space[2] }}>
            {confirmCancel ? (
              <View style={{ gap: space[3] }}>
                <Text role="body">{t("events.order.cancel.ask")}</Text>
                <Button
                  variant="destructive"
                  label={t("events.order.cancel.yes")}
                  loading={busy}
                  onPress={() => void cancel()}
                />
                <Button
                  variant="secondary"
                  label={t("events.order.cancel.no")}
                  disabled={busy}
                  onPress={() => setConfirmCancel(false)}
                />
              </View>
            ) : (
              <>
                <Button
                  variant="secondary"
                  label={t("events.order.checkAgain")}
                  disabled={busy}
                  onPress={() => void checkAgain()}
                />
                <Button
                  flush
                  variant="destructiveTertiary"
                  label={t("events.order.cancel")}
                  disabled={busy}
                  onPress={() => setConfirmCancel(true)}
                />
              </>
            )}
          </View>
        ) : null}

        {phase === "failed" || phase === "expired" || phase === "cancelled" ? (
          <View style={{ gap: space[2] }}>
            {event ? (
              <Button
                variant={canPay ? "secondary" : "primary"}
                label={t(
                  phase === "failed" ? "tickets.order.backToEvent" : "events.order.chooseAgain",
                )}
                onPress={toEvent}
              />
            ) : null}
          </View>
        ) : null}

        {phase === "confirmed" && event ? (
          <Button flush variant="tertiary" label={t("events.order.seeEvent")} onPress={toEvent} />
        ) : null}
      </Screen>

      {canPay ? (
        <StickyBar
          note={
            <Text role="caption" tone="muted">
              {t("events.checkout.hold")}
            </Text>
          }
        >
          <Text role="bodyStrong" numeric style={{ flexShrink: 0 }}>
            {money(dueNow)}
          </Text>
          <View style={{ flex: 1, flexDirection: "row", justifyContent: "flex-end" }}>
            <Button
              label={t(phase === "failed" ? "events.order.tryAgain" : "events.order.pay", {
                amount: money(dueNow),
              })}
              loading={busy}
              onPress={() => void pay()}
            />
          </View>
        </StickyBar>
      ) : null}
    </View>
  );
}
