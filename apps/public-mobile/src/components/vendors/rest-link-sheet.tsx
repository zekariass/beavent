import { defaultDisplayPreferences, formatDualDate, formatDualTime } from "@beavent/calendar";
import { BottomSheet, Button, Skeleton, Banner, Text, useApp } from "@beavent/native";
import { space } from "@beavent/ui";
import { calendarLanguage } from "@beavent/venue";
import { useEffect, useState } from "react";
import { Linking, Share, View } from "react-native";

import { isOffline } from "@/vendors/api";
import { money, type Money } from "@/vendors/model";

type Link =
  | { status: "loading" }
  | { status: "ready"; url: string; expiresAt: string; amount: Money }
  | { status: "error"; message: string };

/**
 * "Get a link to pay the rest" (V-07 and the booking page): the rest is paid through a payment link, here on this phone
 * or sent on to whoever pays. The link is asked for when the sheet opens; nothing is charged by asking.
 */
export function RestLinkSheet(props: {
  bookingId: string;
  timeZone: string;
  visible: boolean;
  onClose: () => void;
}) {
  // Mounted only while open, so each opening asks for a fresh link.
  return props.visible ? <OpenSheet {...props} /> : null;
}

function OpenSheet({
  bookingId,
  timeZone,
  visible,
  onClose,
}: {
  bookingId: string;
  timeZone: string;
  visible: boolean;
  onClose: () => void;
}) {
  const { api, t, language } = useApp();
  const [link, setLink] = useState<Link>({ status: "loading" });
  useEffect(() => {
    let cancelled = false;
    api
      .POST("/v1/me/vendor-bookings/{bookingId}/balance-link", {
        params: { path: { bookingId } },
      })
      .then(({ data, response }) => {
        if (cancelled) return;
        if (data)
          setLink({
            status: "ready",
            url: data.url,
            expiresAt: data.expiresAt,
            amount: data.amount,
          });
        else
          setLink({
            status: "error",
            message:
              response.status === 409
                ? t("eventServices.booking.restSheet.none")
                : response.status === 503
                  ? t("eventServices.payUnavailable")
                  : t("eventServices.booking.restSheet.error"),
          });
      })
      .catch((error: unknown) => {
        if (!cancelled)
          setLink({
            status: "error",
            message: isOffline(error)
              ? t("error.offline")
              : t("eventServices.booking.restSheet.error"),
          });
      });
    return () => {
      cancelled = true;
    };
  }, [api, bookingId, t]);

  const prefs = defaultDisplayPreferences(calendarLanguage(language), timeZone);
  const until =
    link.status === "ready"
      ? `${formatDualDate(link.expiresAt, prefs, { year: false }).primary}, ${formatDualTime(link.expiresAt, prefs).primary}`
      : "";
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={t("eventServices.booking.restSheet.title")}
      closeLabel={t("booking.close")}
      footer={
        link.status === "ready" ? (
          <View style={{ gap: space[3] }}>
            <Button
              block
              label={t("eventServices.booking.restSheet.open")}
              onPress={() => void Linking.openURL(link.url).catch(() => undefined)}
            />
            <Button
              block
              variant="secondary"
              label={t("eventServices.booking.restSheet.share")}
              onPress={() => void Share.share({ message: link.url }).catch(() => undefined)}
            />
          </View>
        ) : undefined
      }
    >
      {link.status === "loading" ? (
        <View style={{ gap: space[2] }}>
          <Skeleton height={20} width="90%" />
          <Skeleton height={20} width="60%" />
        </View>
      ) : link.status === "error" ? (
        <Banner tone="warning">{link.message}</Banner>
      ) : (
        <Text role="body" tone="muted">
          {t("eventServices.booking.restSheet.body", {
            amount: money(link.amount, language),
            until,
          })}
        </Text>
      )}
    </BottomSheet>
  );
}
