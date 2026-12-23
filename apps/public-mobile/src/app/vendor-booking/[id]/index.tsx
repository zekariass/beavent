import {
  Banner,
  BottomSheet,
  Button,
  EmptyState,
  Screen,
  Section,
  SignInPanel,
  SkeletonRows,
  StatusLabel,
  Text,
  TextField,
  useApp,
  useToast,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Linking, View } from "react-native";

import { PaymentWaiting } from "@/components/booking/payment-waiting";
import { StarInput } from "@/components/reviews/star-input";
import { Fact } from "@/components/vendors/lines";
import { RestLinkSheet } from "@/components/vendors/rest-link-sheet";
import { fetchBooking, fetchVendor, isOffline, useResource } from "@/vendors/api";
import {
  BOOKING_TONE,
  canCancel,
  canPayRest,
  cancellationSentence,
  cancelOutcome,
  cancelOutcomeSentence,
  dualDayLine,
  money,
  refundSentence,
  shortDay,
  stillToPayMinor,
  type VendorBooking,
} from "@/vendors/model";

/**
 * A vendor booking (docs/11 §8): status and payment, what was booked and when, the money (total, paid, still to pay and
 * by when), and what can be done now. While the deposit is being paid it waits for the payment like an appointment does
 * and moves to "booked" (V-07) when it is confirmed. Cancel says what comes back first; after the event, a review.
 */
export default function VendorBookingScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { api, t, language, signedIn } = useApp();
  const router = useRouter();
  const toast = useToast();
  const { state, reload, set } = useResource(
    (client) => fetchBooking(client, id),
    [id],
    signedIn === true,
  );
  const booking = state.status === "ready" ? state.data : null;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [link, setLink] = useState(false);
  const [phone, setPhone] = useState<string | undefined>();
  const wasHeld = useRef(false);

  // The vendor's number for "Call".
  const vendorId = booking?.vendorId;
  useEffect(() => {
    if (!vendorId) return;
    let cancelled = false;
    fetchVendor(api, vendorId)
      .then((v) => !cancelled && setPhone(v.phone))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [api, vendorId]);

  // While the deposit is being paid the person is on the provider's page, outside the app: ask now and then.
  const held = booking?.status === "HELD";
  useEffect(() => {
    if (!held) return;
    wasHeld.current = true;
    const timer = setInterval(() => {
      api
        .POST("/v1/me/vendor-bookings/{bookingId}/payment/check", {
          params: { path: { bookingId: id } },
        })
        .then(({ data }) => data && set(data))
        .catch(() => undefined);
    }, 4000);
    return () => clearInterval(timer);
  }, [api, held, id, set]);
  // Paid just now: the "booked" page.
  useEffect(() => {
    if (booking?.status === "CONFIRMED" && wasHeld.current) {
      wasHeld.current = false;
      router.replace({ pathname: "/vendor-booking/[id]/booked", params: { id } });
    }
  }, [booking?.status, id, router]);

  const header = <Stack.Screen options={{ title: t("eventServices.booking.title") }} />;
  if (signedIn === false)
    return (
      <Screen edges={[]}>
        {header}
        <Text role="body">{t("eventServices.booking.signedOut")}</Text>
        <SignInPanel askName />
      </Screen>
    );
  if (state.status === "loading" || signedIn === null)
    return (
      <Screen edges={[]}>
        {header}
        <SkeletonRows count={6} />
      </Screen>
    );
  if (state.status === "error")
    return (
      <Screen edges={[]}>
        {header}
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
  const now = state.at;
  const name = b.vendorName ?? "";
  const rest = stillToPayMinor(b);
  const settled = b.balanceSettled
    ? t(
        b.balanceSettled === "ONLINE"
          ? "eventServices.booking.restPaid"
          : b.balanceSettled === "DIRECT"
            ? "eventServices.booking.restDirect"
            : "eventServices.booking.restPresumed",
      )
    : null;
  const outcome = cancelOutcome(b, now);

  /** Opens the provider's payment page again: accepting the same quote again resumes the same payment. */
  async function pay() {
    setBusy(true);
    setProblem(null);
    try {
      const { data, response } = await api.POST("/v1/me/quotes/{quoteId}/accept", {
        params: { path: { quoteId: b.quoteId } },
        body: { language },
      });
      if (data?.payment.redirectUrl)
        await Linking.openURL(data.payment.redirectUrl).catch(() => undefined);
      else if (!data)
        setProblem(
          response.status === 503 ? t("eventServices.payUnavailable") : t("error.generic"),
        );
    } catch (error) {
      setProblem(isOffline(error) ? t("error.offline") : t("error.generic"));
    } finally {
      setBusy(false);
    }
  }
  async function check() {
    setBusy(true);
    try {
      const { data } = await api.POST("/v1/me/vendor-bookings/{bookingId}/payment/check", {
        params: { path: { bookingId: b.id } },
      });
      if (data) set(data);
    } catch {
      setProblem(t("error.offline"));
    } finally {
      setBusy(false);
    }
  }
  async function cancel() {
    setBusy(true);
    setCancelError(null);
    try {
      const { data } = await api.POST("/v1/me/vendor-bookings/{bookingId}/cancel", {
        params: { path: { bookingId: b.id } },
        body: {},
      });
      if (data) {
        set(data);
        setAsking(false);
      } else setCancelError(t("eventServices.booking.cancel.error"));
    } catch (error) {
      setCancelError(
        isOffline(error) ? t("error.offline") : t("eventServices.booking.cancel.error"),
      );
    } finally {
      setBusy(false);
    }
  }

  const refund = refundSentence(b.refund, language, t);
  return (
    <Screen edges={[]}>
      {header}
      {b.status === "HELD" && b.paymentState !== "EXPIRED" ? (
        <PaymentWaiting payment={paymentOf(b)} busy={busy} onPay={pay} onCheck={check} />
      ) : null}
      <View style={{ gap: space[2] }}>
        <StatusLabel
          tone={BOOKING_TONE[b.status]}
          label={t(`eventServices.booking.status.${b.status}`)}
        />
        <Text role="headline" accessibilityRole="header">
          {name}
        </Text>
        <Text role="bodyStrong">{b.description}</Text>
        <Text role="body" tone="muted">
          {dualDayLine(b.eventOn, language)}
        </Text>
        {b.place || b.guests ? (
          <Text role="label" tone="muted">
            {[b.place, b.guests ? t("eventServices.booking.guests", { count: b.guests }) : null]
              .filter(Boolean)
              .join(" · ")}
          </Text>
        ) : null}
      </View>

      {b.status === "CANCELLED" ? (
        <View style={{ gap: space[2] }}>
          <Banner tone="info">
            {b.cancelledBy === "VENDOR"
              ? t("eventServices.booking.cancelledByVendor")
              : b.cancelledBy === "CUSTOMER"
                ? t("eventServices.booking.cancelledByYou")
                : t("eventServices.booking.cancelledBySystem")}
          </Banner>
          {refund ? <Banner tone="info">{refund}</Banner> : null}
        </View>
      ) : null}
      {b.status === "EXPIRED" || (b.status === "HELD" && b.paymentState === "EXPIRED") ? (
        <View style={{ gap: space[3] }}>
          <Banner tone="warning">{t("eventServices.booking.expiredBody")}</Banner>
          <Button
            variant="secondary"
            label={t("eventServices.booking.seeQuotes")}
            onPress={() =>
              router.push({ pathname: "/quote-request/[id]", params: { id: b.requestId } })
            }
          />
        </View>
      ) : null}
      {problem ? <Banner tone="danger">{problem}</Banner> : null}

      <View>
        <Fact label={t("eventServices.booking.total")} value={money(b.total, language)} />
        <Fact label={t("eventServices.booking.deposit")} value={money(b.deposit, language)} />
        <Fact label={t("eventServices.booking.paid")} value={money(b.paid, language)} />
        {rest > 0 ? (
          <Fact
            label={t("eventServices.booking.rest", { date: shortDay(b.balanceDueOn, language) })}
            value={money({ amountMinor: rest, currency: b.total.currency }, language)}
          />
        ) : null}
      </View>
      {settled ? (
        <Text role="label" tone="muted">
          {settled}
        </Text>
      ) : null}
      {b.status === "CONFIRMED" || b.status === "HELD" ? (
        <Text role="label" tone="muted">
          {cancellationSentence(b.freeCancelOn, b.timezone, now, language, t)}
        </Text>
      ) : null}

      <View style={{ gap: space[3] }}>
        {canPayRest(b) ? (
          <Button
            variant="secondary"
            label={t("eventServices.booking.payRest")}
            onPress={() => setLink(true)}
          />
        ) : null}
        {phone && b.status !== "EXPIRED" && b.status !== "CANCELLED" ? (
          <Button
            variant="secondary"
            icon="phone"
            label={t("eventServices.booking.call", { name })}
            onPress={() => void Linking.openURL(`tel:${phone}`).catch(() => undefined)}
          />
        ) : null}
        {canCancel(b, now) ? (
          <View style={{ flexDirection: "row", marginStart: -space[4] }}>
            <Button
              variant="destructiveTertiary"
              size="sm"
              label={t("eventServices.booking.cancel")}
              onPress={() => setAsking(true)}
            />
          </View>
        ) : null}
      </View>

      {b.reviewable ? (
        <Section title={t("eventServices.booking.review.title", { name })}>
          <ReviewBox
            bookingId={b.id}
            onSent={() => {
              toast.show(t("eventServices.booking.review.thanks"));
              set({ ...b, reviewable: false });
            }}
          />
        </Section>
      ) : null}

      <RestLinkSheet
        bookingId={b.id}
        timeZone={b.timezone}
        visible={link}
        onClose={() => setLink(false)}
      />
      <BottomSheet
        visible={asking}
        onClose={() => setAsking(false)}
        title={t("eventServices.booking.cancel.title")}
        closeLabel={t("booking.close")}
        footer={
          <View style={{ gap: space[3] }}>
            <Button
              block
              variant="destructive"
              label={t("eventServices.booking.cancel.confirm")}
              loading={busy}
              onPress={cancel}
            />
            <Button
              block
              variant="secondary"
              label={t("eventServices.booking.cancel.keep")}
              onPress={() => setAsking(false)}
            />
          </View>
        }
      >
        <View style={{ gap: space[3] }}>
          <Text role="body">{cancelOutcomeSentence(outcome, b, language, t)}</Text>
          {cancelError ? <Banner tone="danger">{cancelError}</Banner> : null}
        </View>
      </BottomSheet>
    </Screen>
  );
}

/** The payment waiting screen reads a `PaymentStatus`; a vendor booking's deposit fits it. */
function paymentOf(b: VendorBooking) {
  return {
    state: b.paymentState === "FAILED" ? ("FAILED" as const) : ("AWAITING_PAYMENT" as const),
    dueNowMinor: b.deposit.amountMinor,
    paidMinor: b.paid.amountMinor,
    atVenueMinor: b.balance.amountMinor,
    currency: b.deposit.currency,
    expiresAt: b.holdExpiresAt,
  };
}

function ReviewBox({ bookingId, onSent }: { bookingId: string; onSent: () => void }) {
  const { api, t } = useApp();
  const [rating, setRating] = useState(0);
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  async function send() {
    if (rating < 1) return setMessage(t("eventServices.booking.review.pickStars"));
    setBusy(true);
    setMessage(null);
    try {
      const { data } = await api.POST("/v1/me/vendor-bookings/{bookingId}/review", {
        params: { path: { bookingId } },
        body: { rating, body: body.trim() || undefined },
      });
      if (data) onSent();
      else setMessage(t("eventServices.booking.review.error"));
    } catch {
      setMessage(t("eventServices.booking.review.error"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={{ gap: space[3] }}>
      <View style={{ marginStart: -space[3] }}>
        <StarInput value={rating} onChange={setRating} />
      </View>
      <TextField
        label={t("eventServices.booking.review.comment")}
        value={body}
        onChangeText={setBody}
        multiline
        maxLength={2000}
      />
      {message ? (
        <Text role="label" tone="danger" accessibilityLiveRegion="polite">
          {message}
        </Text>
      ) : null}
      <View style={{ flexDirection: "row" }}>
        <Button label={t("eventServices.booking.review.send")} loading={busy} onPress={send} />
      </View>
    </View>
  );
}
