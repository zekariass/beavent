import { isProblem } from "@beavent/api-client";
import { problemMessage } from "@beavent/i18n";
import { Banner, Button, Text, useApp } from "@beavent/native";
import { space } from "@beavent/ui";
import { price } from "@beavent/venue";
import { useState } from "react";
import { View } from "react-native";

/**
 * What a ticket holder does when the event was postponed (frame EV4): keep the tickets (nothing to send: they stay valid)
 * or ask for the money back for the whole order. The time to ask is the organizer's (the server says when it has
 * passed); asking is confirmed first, because the tickets of the order stop working.
 */
export function PostponedChoice({
  orderId,
  onRefunded,
}: {
  orderId: string;
  onRefunded?: () => void;
}) {
  const { api, t, language } = useApp();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [kept, setKept] = useState(false);
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: string } | null>(null);

  async function refund() {
    setBusy(true);
    setMessage(null);
    try {
      const { data, error } = await api.POST("/v1/me/event-orders/{orderId}/postponement-refund", {
        params: { path: { orderId } },
      });
      if (data) {
        setMessage({
          tone: "success",
          text: t("tickets.state.postponed.done", {
            amount: price(data.refundedMinor, data.currency, language),
          }),
        });
        setAsking(false);
        onRefunded?.();
      } else
        setMessage({
          tone: "danger",
          text:
            isProblem(error) && error.status === 409
              ? t("tickets.state.postponed.closed")
              : problemMessage(error, t, { language }),
        });
    } catch {
      setMessage({ tone: "danger", text: t("events.order.offline") });
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={{ gap: space[3] }}>
      {message ? <Banner tone={message.tone}>{message.text}</Banner> : null}
      {message?.tone === "success" ? null : kept ? (
        <Text role="body" accessibilityLiveRegion="polite">
          {t("web.event.kept")}
        </Text>
      ) : asking ? (
        <View style={{ gap: space[3] }}>
          <Text role="body">{t("tickets.state.postponed.ask")}</Text>
          <Button
            variant="destructive"
            label={t("tickets.state.postponed.confirm")}
            loading={busy}
            onPress={() => void refund()}
          />
          <Button
            variant="secondary"
            label={t("events.order.cancel.no")}
            disabled={busy}
            onPress={() => setAsking(false)}
          />
        </View>
      ) : (
        <>
          <Button
            variant="primary"
            label={t("tickets.state.postponed.keep")}
            onPress={() => setKept(true)}
          />
          <Button
            variant="secondary"
            label={t("tickets.state.postponed.refund")}
            onPress={() => setAsking(true)}
          />
        </>
      )}
    </View>
  );
}
