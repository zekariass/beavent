import type { Schemas } from "@beavent/api-client";
import { defaultDisplayPreferences, formatDualDate, formatDualTime } from "@beavent/calendar";
import { formatDuration, localized } from "@beavent/i18n";
import {
  Banner,
  BottomSheet,
  Button,
  Divider,
  EmptyState,
  ListRow,
  Screen,
  Section,
  SignInPanel,
  SkeletonRows,
  Text,
  useApp,
} from "@beavent/native";
import { space } from "@beavent/ui";
import {
  calendarLanguage,
  cancelNotice,
  price,
  refundNotice,
  termsSentences,
} from "@beavent/venue";
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Linking, View } from "react-native";

import { PaymentWaiting } from "@/components/booking/payment-waiting";
import { AskForRefund } from "@/components/refund/ask-for-refund";
import { ReviewForm } from "@/components/reviews/review-form";
import { enablePush, pushState, type PushState } from "@/lib/push";
import { StarRow } from "@/components/reviews/star-row";
import { useMenuNames } from "@/hooks/use-menu-names";
import { calendarUrl } from "@/lib/calendar-link";

/** Appointment detail (S-11): status, when and where, what and with whom, the terms, and what can be done now. */
export default function AppointmentScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { api, t, language, signedIn } = useApp();
  const router = useRouter();
  const [a, setA] = useState<Schemas["AppointmentDetail"] | null | "error" | "offline" | "gone">(
    null,
  );
  const [attempt, setAttempt] = useState(0);
  const [justCancelled, setJustCancelled] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [forms, setForms] = useState<Schemas["MyFormDue"][]>([]);
  const [reviews, setReviews] = useState<Schemas["MyReviews"] | null>(null);
  const [reviewsAgain, setReviewsAgain] = useState(0);
  const [phone, setPhone] = useState<PushState | null>(null);
  useEffect(() => {
    void pushState().then(setPhone);
  }, []);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      void reviewsAgain; // asking again after a review was written is the point of this dependency
      void attempt; // a retry from the error state asks again
      if (signedIn !== true) return;
      let cancelled = false;
      api
        .GET("/v1/me/appointments/{appointmentId}", { params: { path: { appointmentId: id! } } })
        .then(({ data, response }) => {
          if (!cancelled) setA(data ?? (response.status === 404 ? "gone" : "error"));
        })
        .catch(
          () => !cancelled && setA((was) => (was && typeof was === "object" ? was : "offline")),
        );
      // A completed visit can be reviewed here; the answer says whether it still waits or already has a review.
      api
        .GET("/v1/me/reviews")
        .then(({ data }) => !cancelled && setReviews(data ?? null))
        .catch(() => undefined);
      // Forms to fill in before the visit (refreshed when coming back from one).
      api
        .GET("/v1/me/appointments/{appointmentId}/forms", {
          params: { path: { appointmentId: id! } },
        })
        .then(({ data }) => !cancelled && setForms(data?.items ?? []))
        .catch(() => undefined);
      return () => {
        cancelled = true;
      };
    }, [api, id, reviewsAgain, attempt, signedIn]),
  );
  // While the deposit is unpaid, ask now and then: the person pays on the provider's page, outside the app.
  const waitingForPayment = typeof a === "object" && a !== null && a.status === "PENDING_PAYMENT";
  useFocusEffect(
    useCallback(() => {
      if (!waitingForPayment) return;
      const timer = setInterval(() => {
        api
          .POST("/v1/me/appointments/{appointmentId}/payment/check", {
            params: { path: { appointmentId: id! } },
          })
          .then(({ data }) => data && setA(data))
          .catch(() => undefined);
      }, 4000);
      return () => clearInterval(timer);
    }, [api, id, waitingForPayment]),
  );
  const names = useMenuNames(typeof a === "object" && a?.place ? [a.place] : []);

  if (signedIn === false)
    return (
      <Screen edges={[]}>
        <Stack.Screen options={{ title: t("appointment.title") }} />
        <Text role="body">{t("appointment.signedOut")}</Text>
        <SignInPanel />
      </Screen>
    );
  if (a === "error" || a === "offline" || a === "gone")
    return (
      <Screen edges={[]}>
        <Stack.Screen options={{ title: t("appointment.title") }} />
        <EmptyState
          title={a === "gone" ? t("appointment.gone") : t("error.generic")}
          body={a === "offline" ? t("error.offline") : undefined}
          action={
            a === "gone"
              ? undefined
              : {
                  label: t("action.retry"),
                  onPress: () => {
                    setA(null);
                    setAttempt((n) => n + 1);
                  },
                }
          }
        />
      </Screen>
    );
  if (!a)
    return (
      <Screen edges={[]}>
        <Stack.Screen options={{ title: t("appointment.title") }} />
        <SkeletonRows count={5} />
      </Screen>
    );

  const prefs = defaultDisplayPreferences(calendarLanguage(language), a.timezone);
  const date = formatDualDate(a.start, prefs, { weekday: true });
  const time = formatDualTime(a.start, prefs);
  const minutes = Math.round((new Date(a.end).getTime() - new Date(a.start).getTime()) / 60000);
  const business = a.place?.businessName ?? "";
  const waiting = reviews?.pending.some((p) => p.appointmentId === a.id) ?? false;
  const written = reviews?.reviews.find((r) => r.appointmentId === a.id);
  const finished = ["CANCELLED", "DECLINED", "EXPIRED", "COMPLETED", "NO_SHOW"].includes(a.status);
  const banner =
    a.status === "PENDING_PAYMENT" && a.payment?.state !== "EXPIRED"
      ? null
      : a.status === "REQUESTED"
        ? { tone: "info" as const, text: t("appointment.requested", { name: business }) }
        : a.status === "DECLINED"
          ? { tone: "warning" as const, text: t("appointment.declined", { name: business }) }
          : a.status === "EXPIRED"
            ? { tone: "warning" as const, text: t("appointment.expired") }
            : a.status === "CANCELLED"
              ? justCancelled
                ? { tone: "success" as const, text: t("appointment.cancelled.done") }
                : { tone: "info" as const, text: t("appointment.cancelled") }
              : null;
  const refundText = refundNotice(a, language, t);
  const terms = termsSentences(a.booking.policy, a.timezone, language, t);
  const paid = a.payment?.paidMinor ?? 0;
  const cancelInfo = a.cancellation;
  const money = cancelInfo.currency ?? a.payment?.currency ?? a.booking.currency;

  async function pay() {
    setBusy(true);
    setError(null);
    const { data, error: problem } = await api.POST("/v1/me/appointments/{appointmentId}/payment", {
      params: { path: { appointmentId: typeof a === "object" && a ? a.id : "" } },
      body: { language },
    });
    setBusy(false);
    if (data?.redirectUrl) await Linking.openURL(data.redirectUrl).catch(() => undefined);
    else if (!data) {
      setError(
        problem && "code" in problem && problem.code === "PAYMENT_UNAVAILABLE"
          ? t("booking.payment.unavailable")
          : t("booking.error"),
      );
    }
  }

  async function checkPaid() {
    setBusy(true);
    const { data } = await api.POST("/v1/me/appointments/{appointmentId}/payment/check", {
      params: { path: { appointmentId: typeof a === "object" && a ? a.id : "" } },
    });
    setBusy(false);
    if (data) setA(data);
  }

  async function cancel() {
    setBusy(true);
    setCancelError(null);
    try {
      const { data } = await api.POST("/v1/me/appointments/{appointmentId}/cancel", {
        params: { path: { appointmentId: typeof a === "object" && a ? a.id : "" } },
        body: {},
      });
      if (data) {
        setA(data);
        setAsking(false);
        setJustCancelled(true);
      } else setCancelError(t("booking.error"));
    } catch {
      setCancelError(t("error.offline"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen edges={[]}>
      <Stack.Screen options={{ title: t("appointment.title") }} />
      {a.status === "PENDING_PAYMENT" && a.payment && a.payment.state !== "EXPIRED" ? (
        <PaymentWaiting payment={a.payment} busy={busy} onPay={pay} onCheck={checkPaid} />
      ) : null}
      <View style={{ gap: space[1] }}>
        <Text
          role="labelStrong"
          tone={
            a.status === "CONFIRMED" || a.status === "COMPLETED"
              ? "success"
              : a.status === "PENDING_PAYMENT" || a.status === "REQUESTED"
                ? "warning"
                : a.status === "CANCELLED" || a.status === "DECLINED" || a.status === "NO_SHOW"
                  ? "danger"
                  : "muted"
          }
        >
          {t(`status.${a.status}`)}
        </Text>
        <Text role="display" accessibilityRole="header">
          {date.primary}
        </Text>
        <Text role="bodyStrong">
          {time.primary} · {formatDuration(minutes, t)}
        </Text>
        <Text role="caption" tone="muted">
          {date.secondary} · {time.secondary}
        </Text>
        <Text role="caption" tone="muted">
          {t("appointment.reference", { reference: a.reference })}
        </Text>
      </View>
      {banner ? <Banner tone={banner.tone}>{banner.text}</Banner> : null}
      {refundText ? <Banner tone="info">{refundText}</Banner> : null}
      {error ? <Banner tone="danger">{error}</Banner> : null}
      {a.status !== "PENDING_PAYMENT" && a.status !== "REQUESTED" ? (
        <AskForRefund appointmentId={a.id} business={business} />
      ) : null}

      {phone === "off" && (a.status === "CONFIRMED" || a.status === "REQUESTED") ? (
        <Section title={t("notifications.title")}>
          <Text>{t("notifications.phone.prompt")}</Text>
          <View style={{ flexDirection: "row" }}>
            <Button
              variant="secondary"
              label={t("notifications.phone.turnOn")}
              onPress={() => void enablePush(api, language).then(setPhone)}
            />
          </View>
        </Section>
      ) : null}
      {a.status === "COMPLETED" && waiting ? (
        <Section title={t("reviews.write")}>
          <ReviewForm appointmentId={a.id} onSaved={() => setReviewsAgain((n) => n + 1)} />
        </Section>
      ) : null}
      {a.status === "COMPLETED" && written ? (
        <Section title={t("reviews.mine.title")}>
          <View style={{ gap: space[2] }}>
            <StarRow rating={written.rating} />
            {written.body ? <Text>{written.body}</Text> : null}
            <View style={{ flexDirection: "row" }}>
              <Button
                variant="tertiary"
                size="sm"
                label={t("reviews.page.title")}
                onPress={() => router.push("/reviews")}
              />
            </View>
          </View>
        </Section>
      ) : null}

      {!finished && forms.length > 0 ? (
        <Section title={t("appointment.forms.title")}>
          <View style={{ marginHorizontal: -space[4] }}>
            {forms.map((f, k) => (
              <View key={f.formId}>
                {k > 0 && <Divider />}
                <ListRow
                  title={localized(f.title, language)}
                  subtitle={f.required ? undefined : t("appointment.forms.optional")}
                  trailing={f.done ? t("appointment.forms.done") : t("appointment.forms.todo")}
                  chevron
                  onPress={() => router.push(`/appointment/${a.id}/form/${f.formId}`)}
                />
              </View>
            ))}
          </View>
        </Section>
      ) : null}

      {a.place ? (
        <View style={{ gap: space[3] }}>
          <View style={{ marginHorizontal: -space[4] }}>
            <ListRow
              title={business}
              subtitle={a.place.landmark ?? undefined}
              chevron
              onPress={() => router.push(`/b/${a.place!.businessSlug}/${a.place!.locationSlug}`)}
            />
          </View>
          {a.place.phone && !finished ? (
            <View style={{ alignSelf: "flex-start" }}>
              <Button
                variant="secondary"
                label={t("venue.call")}
                onPress={() => Linking.openURL(`tel:${a.place!.phone}`)}
              />
            </View>
          ) : null}
        </View>
      ) : null}

      <View>
        {a.booking.items.map((i, k) => (
          <View key={i.variantId + i.start}>
            {k > 0 && <Divider inset={0} />}
            <View
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                paddingVertical: space[3],
                gap: space[4],
              }}
            >
              <View style={{ flex: 1 }}>
                <Text role="body">
                  {names.get(i.variantId)?.service ?? i.serviceName}
                  {(names.get(i.variantId)?.variant ?? i.variantName)
                    ? ` · ${names.get(i.variantId)?.variant ?? i.variantName}`
                    : ""}
                </Text>
                <Text role="caption" tone="muted">
                  {t("booking.review.with", { name: i.staffName })}
                </Text>
              </View>
              <Text role="body" numeric>
                {price(
                  i.priceMinor + i.addons.reduce((s, x) => s + x.priceMinor, 0),
                  i.currency,
                  language,
                )}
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
          <Text role="bodyStrong">{t("booking.review.total")}</Text>
          <Text role="bodyStrong" numeric>
            {price(a.booking.totalMinor, a.booking.currency, language)}
          </Text>
        </View>
        {a.payment && a.payment.state !== "NOT_REQUIRED" && !finished ? (
          <View style={{ gap: space[1], paddingBottom: space[3] }}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", gap: space[4] }}>
              <Text role="body">
                {a.payment.state === "PAID" ? t("appointment.depositPaid") : t("payment.dueNow")}
              </Text>
              <Text role="body" numeric>
                {price(a.payment.dueNowMinor, a.payment.currency, language)}
              </Text>
            </View>
            {a.payment.atVenueMinor > 0 ? (
              <View
                style={{ flexDirection: "row", justifyContent: "space-between", gap: space[4] }}
              >
                <Text role="body" tone="muted">
                  {t("appointment.payAtVenueLeft")}
                </Text>
                <Text role="body" tone="muted" numeric>
                  {price(a.payment.atVenueMinor, a.payment.currency, language)}
                </Text>
              </View>
            ) : null}
          </View>
        ) : null}
      </View>

      {!finished && terms.length > 0 ? (
        <Section title={t("appointment.terms.title")}>
          <View style={{ gap: space[1] }}>
            {terms.map((line) => (
              <Text key={line} role="body">
                {line}
              </Text>
            ))}
          </View>
        </Section>
      ) : null}

      <View style={{ gap: space[3] }}>
        {a.status === "CONFIRMED" || a.status === "REQUESTED" ? (
          <Button
            block
            variant="secondary"
            label={t("booking.done.addToCalendar")}
            onPress={() =>
              Linking.openURL(
                calendarUrl({
                  title: `${business}: ${a.booking.items.map((i) => i.serviceName).join(", ")}`,
                  start: a.start,
                  end: a.end,
                  location: [business, a.place?.landmark].filter(Boolean).join(", "),
                  details: t("appointment.reference", { reference: a.reference }),
                }),
              ).catch(() => undefined)
            }
          />
        ) : null}
        {a.canReschedule ? (
          <Button
            block
            variant="secondary"
            label={t("appointment.reschedule")}
            onPress={() => router.push(`/appointment/${a.id}/reschedule`)}
          />
        ) : a.cancellation.allowed && a.status === "CONFIRMED" ? (
          <Text role="body" tone="muted">
            {t("appointment.callToChange")}
          </Text>
        ) : null}
        {a.cancellation.allowed && !asking ? (
          <View style={{ alignSelf: "flex-start" }}>
            <Button
              flush
              variant="destructiveTertiary"
              label={
                a.status === "REQUESTED" ? t("appointment.cancelRequest") : t("appointment.cancel")
              }
              onPress={() => {
                setCancelError(null);
                setAsking(true);
              }}
            />
          </View>
        ) : null}
        {finished && a.place ? (
          <Button
            block
            // One primary action per screen: while the review form shows, "Post review" is it.
            variant={a.status === "COMPLETED" && waiting ? "secondary" : "primary"}
            label={
              a.status === "DECLINED" ? t("appointment.findAnother") : t("appointment.bookAgain")
            }
            onPress={() => router.push(`/b/${a.place!.businessSlug}/${a.place!.locationSlug}/book`)}
          />
        ) : null}
      </View>
      <BottomSheet
        visible={asking}
        onClose={() => setAsking(false)}
        title={t("appointment.cancelTitle")}
        closeLabel={t("booking.close")}
        footer={
          <View style={{ gap: space[2] }}>
            <Button
              block
              variant="destructive"
              loading={busy}
              label={
                a.status === "REQUESTED" ? t("appointment.cancelRequest") : t("appointment.cancel")
              }
              onPress={cancel}
            />
            <Button
              block
              variant="secondary"
              label={t("appointment.keep")}
              disabled={busy}
              onPress={() => setAsking(false)}
            />
          </View>
        }
      >
        <View style={{ gap: space[3] }}>
          {/* The sentence says what cancelling now costs; the lines break down a payment already made. */}
          <Text role="body">{cancelNotice(a, language, t)}</Text>
          {paid > 0 ? (
            <View>
              <MoneyLine
                label={t("appointment.cancelSheet.paid")}
                amount={price(paid, money, language)}
              />
              <MoneyLine
                label={t("appointment.cancelSheet.refund")}
                amount={price(cancelInfo.refundMinor, money, language)}
                strong
              />
              {cancelInfo.keptMinor > 0 ? (
                <MoneyLine
                  label={t("appointment.cancelSheet.kept", { business })}
                  amount={price(cancelInfo.keptMinor, money, language)}
                />
              ) : null}
            </View>
          ) : null}
          {terms.map((line) => (
            <Text key={line} role="caption" tone="muted">
              {line}
            </Text>
          ))}
          {cancelError ? <Banner tone="danger">{cancelError}</Banner> : null}
        </View>
      </BottomSheet>
    </Screen>
  );
}

/** One line of money in the cancel sheet: what it is, the all-in amount. */
function MoneyLine({ label, amount, strong }: { label: string; amount: string; strong?: boolean }) {
  return (
    <View
      style={{
        flexDirection: "row",
        justifyContent: "space-between",
        gap: space[4],
        paddingVertical: space[2],
      }}
    >
      <Text role={strong ? "bodyStrong" : "body"} style={{ flex: 1 }}>
        {label}
      </Text>
      <Text role={strong ? "bodyStrong" : "body"} numeric>
        {amount}
      </Text>
    </View>
  );
}
