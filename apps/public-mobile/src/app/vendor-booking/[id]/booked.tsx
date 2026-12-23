import {
  Banner,
  Button,
  EmptyState,
  Icon,
  IconButton,
  Screen,
  SignInPanel,
  SkeletonRows,
  Text,
  useApp,
  useToast,
} from "@beavent/native";
import { radius, space } from "@beavent/ui";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";

import { Fact } from "@/components/vendors/lines";
import { RestLinkSheet } from "@/components/vendors/rest-link-sheet";
import { fetchBooking, fetchRequest, useResource } from "@/vendors/api";
import { chipDay, dualDayShort, money, stillToPayMinor } from "@/vendors/model";

/**
 * Deposit paid (V-07): the booking is made. A done circle, "{vendor} is booked", when and where, what was paid and what
 * is still to pay and by when, and that the other vendors were told. The rest of the screen is two ways on: see the
 * booking, and get a link to pay the rest.
 */
export default function BookedScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, language, signedIn, colors } = useApp();
  const router = useRouter();
  const toast = useToast();
  const { state, reload } = useResource((api) => fetchBooking(api, id), [id], signedIn === true);
  const booking = state.status === "ready" ? state.data : null;
  // How many other vendors were told: the request knows its vendors.
  const requestId = booking?.requestId;
  const { state: request } = useResource(
    (api) => fetchRequest(api, requestId ?? ""),
    [requestId],
    requestId !== undefined,
  );
  const [link, setLink] = useState(false);
  const shown = useRef(false);
  useEffect(() => {
    if (booking?.status === "CONFIRMED" && !shown.current) {
      shown.current = true;
      toast.show(t("eventServices.booked.toast", { name: booking.vendorName ?? "" }));
    }
  }, [booking, t, toast]);
  // Not a paid booking (a link opened by hand): the booking page says what it is.
  useEffect(() => {
    if (booking && booking.status !== "CONFIRMED" && booking.status !== "COMPLETED") {
      router.replace({ pathname: "/vendor-booking/[id]", params: { id } });
    }
  }, [booking, id, router]);

  const done = () => {
    try {
      router.dismissAll();
    } catch {
      router.replace("/bookings");
    }
  };
  const seeBooking = () => router.replace({ pathname: "/vendor-booking/[id]", params: { id } });

  if (signedIn === false)
    return (
      <Screen edges={["top"]}>
        <Text role="body">{t("eventServices.booking.signedOut")}</Text>
        <SignInPanel askName />
      </Screen>
    );
  if (state.status === "loading" || signedIn === null || (booking && booking.status === "HELD"))
    return (
      <Screen edges={["top"]}>
        <SkeletonRows count={4} />
      </Screen>
    );
  if (state.status === "error")
    return (
      <Screen edges={["top"]}>
        <EmptyState
          icon={state.offline ? "wifiOff" : undefined}
          title={
            state.notFound ? t("eventServices.booking.gone") : t("eventServices.booking.error")
          }
          body={state.offline ? t("error.offline") : undefined}
          action={state.notFound ? undefined : { label: t("action.retry"), onPress: reload }}
        />
      </Screen>
    );

  const b = state.data;
  const rest = stillToPayMinor(b);
  const name = b.vendorName ?? "";
  const others =
    request.status === "ready"
      ? request.data.vendors.filter((v) => v.lostReason === "CHOSE_OTHER").length
      : 0;
  return (
    <Screen edges={["top"]}>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={{ alignItems: "flex-end" }}>
        <IconButton
          icon="close"
          label={t("eventServices.booked.close")}
          variant="plain"
          onPress={done}
        />
      </View>
      <View style={{ gap: space[4] }}>
        <View
          style={{
            width: 64,
            height: 64,
            borderRadius: radius.full,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: colors.successSubtle,
          }}
        >
          <Icon name="check" size="lg" tone="success" />
        </View>
        <Text role="headline" accessibilityRole="header" accessibilityLiveRegion="polite">
          {t("eventServices.booked.title", { name })}
        </Text>
        <Text role="body" tone="muted">
          {t("eventServices.booked.body", { name })}
        </Text>
      </View>
      <View>
        <Fact label={t("eventServices.booked.when")} value={dualDayShort(b.eventOn, language)} />
        {b.place ? <Fact label={t("eventServices.booked.where")} value={b.place} /> : null}
        <Fact label={t("eventServices.booked.paid")} value={money(b.paid, language)} />
        {rest > 0 ? (
          <Fact
            label={t("eventServices.booked.stillToPay")}
            value={t("eventServices.booked.stillValue", {
              amount: money({ amountMinor: rest, currency: b.total.currency }, language),
              date: chipDay(b.balanceDueOn, language),
            })}
          />
        ) : null}
      </View>
      {others > 0 ? (
        <Banner tone="info">{t("eventServices.booked.others", { count: others })}</Banner>
      ) : null}
      <View style={{ gap: space[3] }}>
        <Button block label={t("eventServices.booked.see")} onPress={seeBooking} />
        {rest > 0 ? (
          <Button
            block
            variant="secondary"
            label={t("eventServices.booked.restLink")}
            onPress={() => setLink(true)}
          />
        ) : null}
        <Button block variant="tertiary" label={t("eventServices.booked.done")} onPress={done} />
      </View>
      <RestLinkSheet
        bookingId={b.id}
        timeZone={b.timezone}
        visible={link}
        onClose={() => setLink(false)}
      />
    </Screen>
  );
}
