import { defaultDisplayPreferences, formatDualDate } from "@beavent/calendar";
import {
  Banner,
  BottomSheet,
  Bleed,
  Button,
  Divider,
  EmptyState,
  OptionRow,
  Screen,
  SignInPanel,
  SkeletonRows,
  StatusLabel,
  StickyActionBar,
  Text,
  useApp,
  useToast,
} from "@beavent/native";
import { layout, space } from "@beavent/ui";
import { calendarLanguage } from "@beavent/venue";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { Linking, View } from "react-native";

import { Fact } from "@/components/vendors/lines";
import { fetchRequest, isOffline, useResource } from "@/vendors/api";
import {
  acceptConflict,
  ANSWER_TONE,
  answerRows,
  cancellationSentence,
  dualDay,
  money,
  quoteLines,
  shortDay,
  type AcceptConflict,
  type AnswerRow,
} from "@/vendors/model";

/**
 * Compare quotes (V-06): the quotes of one request as options, the chosen quote's lines (what it is, the deposit now,
 * the rest and when), the cancellation sentence, and "Accept and pay deposit". Vendors that have not answered, cannot
 * take the date or were not chosen are listed under the options with their status. Accepting holds the vendor's day and
 * opens the payment page; the booking page waits for the payment (V-07 follows).
 */
export default function CompareQuotesScreen() {
  const { id, quote: wanted } = useLocalSearchParams<{ id: string; quote?: string }>();
  const { t, language, signedIn, api } = useApp();
  const router = useRouter();
  const toast = useToast();
  const { state, reload, set } = useResource((client) => fetchRequest(client, id), [id], signedIn === true);
  const [chosen, setChosen] = useState<string | undefined>(wanted);
  const [busy, setBusy] = useState(false);
  // The quote the server refused with a 409; what it means is read from the request as it is after that.
  const [refused, setRefused] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [withdrawing, setWithdrawing] = useState(false);

  const header = <Stack.Screen options={{ title: t("eventServices.compare.title") }} />;
  if (signedIn === false)
    return (
      <Screen edges={[]}>
        {header}
        <Text role="body">{t("eventServices.signedOut")}</Text>
        <SignInPanel askName />
      </Screen>
    );
  if (state.status === "loading" || signedIn === null)
    return (
      <Screen edges={[]}>
        {header}
        <SkeletonRows count={5} />
      </Screen>
    );
  if (state.status === "error")
    return (
      <Screen edges={[]}>
        {header}
        <EmptyState
          icon={state.offline ? "wifiOff" : undefined}
          title={state.notFound ? t("eventServices.compare.gone") : t("eventServices.compare.error")}
          body={state.offline ? t("error.offline") : undefined}
          action={state.notFound ? undefined : { label: t("action.retry"), onPress: reload }}
        />
      </Screen>
    );

  const request = state.data;
  // What counts as expired is decided when the request was read.
  const now = state.at;
  const conflict: AcceptConflict | null = refused ? acceptConflict(request, refused, now) : null;
  const rows = answerRows(request, now);
  const quotes = rows.filter((r) => r.state === "new");
  const others = rows.filter((r) => r.state !== "new");
  const selected =
    quotes.find((r) => r.vendor.quote?.id === chosen)?.vendor ?? quotes[0]?.vendor;
  const quote = selected?.quote;
  const prefs = defaultDisplayPreferences(calendarLanguage(language), request.timezone);
  const day = (instant: string) => formatDualDate(instant, prefs, { weekday: true, year: false }).primary;
  const open = request.status === "OPEN";

  async function accept() {
    if (!quote) return;
    setBusy(true);
    setProblem(null);
    try {
      const { data, response } = await api.POST("/v1/me/quotes/{quoteId}/accept", {
        params: { path: { quoteId: quote.id } },
        body: { language },
      });
      if (data) {
        // The provider's page is outside the app; the booking page waits for the payment (V-07 follows).
        if (data.payment.redirectUrl) await Linking.openURL(data.payment.redirectUrl).catch(() => undefined);
        router.replace({ pathname: "/vendor-booking/[id]", params: { id: data.bookingId } });
      } else if (response.status === 409) {
        // The API's problem has no reason code yet: what happened is read from the request as it is now.
        const fresh = await fetchRequest(api, request.id).catch(() => null);
        if (fresh) set(fresh);
        setRefused(quote.id);
      } else if (response.status === 503) setProblem(t("eventServices.payUnavailable"));
      else setProblem(t("error.generic"));
    } catch (error) {
      setProblem(isOffline(error) ? t("error.offline") : t("error.generic"));
    } finally {
      setBusy(false);
    }
  }

  async function withdraw() {
    setBusy(true);
    try {
      const { data } = await api.POST("/v1/me/quote-requests/{requestId}/withdraw", {
        params: { path: { requestId: request.id } },
      });
      setWithdrawing(false);
      if (data) {
        set(data);
        toast.show(t("eventServices.compare.withdrawn"));
      } else setProblem(t("error.generic"));
    } catch {
      setProblem(t("error.offline"));
    } finally {
      setBusy(false);
    }
  }

  const type = t(`eventType.${request.eventType}`);
  return (
    <View style={{ flex: 1 }}>
      <Screen edges={[]}>
        {header}
        <View style={{ gap: space[1] }}>
          <Text role="label" tone="muted">
            {t("eventServices.compare.summary", {
              type,
              date: shortDay(request.eventOn, language),
              guests: request.guests,
            })}
          </Text>
          <Text role="caption" tone="muted">
            {request.place}
          </Text>
        </View>

        {request.status === "BOOKED" || request.status === "ACCEPTING" ? (
          <View style={{ gap: space[3] }}>
            <Banner tone="info">
              {request.status === "BOOKED"
                ? t("eventServices.compare.booked")
                : t("eventServices.compare.paying")}
            </Banner>
            {request.booking ? (
              <Button
                variant="secondary"
                label={t("eventServices.compare.seeBooking")}
                onPress={() =>
                  router.push({ pathname: "/vendor-booking/[id]", params: { id: request.booking!.id } })
                }
              />
            ) : null}
          </View>
        ) : request.status !== "OPEN" ? (
          <Banner tone="warning">{t("eventServices.compare.closed")}</Banner>
        ) : null}
        {conflict === "beingPaid" ? <Banner tone="warning">{t("eventServices.compare.beingPaid")}</Banner> : null}
        {conflict === "expired" && selected ? (
          <Banner tone="warning">
            {t("eventServices.compare.expiredNow", { name: selected.vendorName })}
          </Banner>
        ) : null}
        {problem ? <Banner tone="danger">{problem}</Banner> : null}

        {quotes.length > 0 ? (
          <View accessibilityRole="radiogroup">
            <Bleed>
              {quotes.map((row, k) => (
                <View key={row.vendor.leadId}>
                  {k > 0 && <Divider inset={layout.gutter} />}
                  <OptionRow
                    title={`${row.vendor.vendorName} · ${money(row.vendor.quote!.total, language)}`}
                    subtitle={t("eventServices.compare.optionSub", {
                      description: row.vendor.quote!.description,
                      deposit: money(row.vendor.quote!.deposit, language),
                    })}
                    selected={row.vendor.quote!.id === quote?.id}
                    onPress={() => setChosen(row.vendor.quote!.id)}
                  />
                </View>
              ))}
              <Divider inset={layout.gutter} />
            </Bleed>
          </View>
        ) : request.status === "OPEN" ? (
          <Text role="body" tone="muted">
            {t("eventServices.compare.noneYet")}
          </Text>
        ) : null}

        {selected && quote ? (
          <View style={{ gap: space[3] }}>
            <Text role="title1" accessibilityRole="header">
              {selected.vendorName}
            </Text>
            <Text role="label" tone="muted">
              {t("eventServices.compare.sent", {
                sent: day(quote.sentAt),
                until: day(quote.validUntil),
              })}
            </Text>
            <View>
              {quoteLines(quote, language, t).map((line) => (
                <Fact key={line.key} label={line.label} value={line.value} strong={line.strong} />
              ))}
            </View>
            {quote.note ? <Text role="body">{quote.note}</Text> : null}
            <Text role="label" tone="muted">
              {cancellationSentence(quote.freeCancelOn, request.timezone, now, language, t)}
            </Text>
          </View>
        ) : null}

        {others.length > 0 ? (
          <Bleed>
            {others.map((row, k) => (
              <View key={row.vendor.leadId}>
                {k > 0 && <Divider inset={layout.gutter} />}
                <OtherRow row={row} />
              </View>
            ))}
          </Bleed>
        ) : null}

        {open ? (
          <View style={{ flexDirection: "row" }}>
            <Button
              variant="destructiveTertiary"
              size="sm"
              label={t("eventServices.compare.withdraw")}
              onPress={() => setWithdrawing(true)}
            />
          </View>
        ) : null}

        <BottomSheet
          visible={conflict === "dayTaken"}
          onClose={() => setRefused(null)}
          title={t("eventServices.compare.dayTaken.title")}
          closeLabel={t("booking.close")}
          footer={<Button block label={t("booking.back")} onPress={() => setRefused(null)} />}
        >
          <Text role="body" tone="muted">
            {t("eventServices.compare.dayTaken.body", {
              name: selected?.vendorName ?? "",
              date: dualDay(request.eventOn, language, { weekday: true, year: false }).primary,
            })}
          </Text>
        </BottomSheet>
        <BottomSheet
          visible={withdrawing}
          onClose={() => setWithdrawing(false)}
          title={t("eventServices.compare.withdraw.title")}
          closeLabel={t("booking.close")}
          footer={
            <View style={{ gap: space[3] }}>
              <Button
                block
                variant="destructive"
                label={t("eventServices.compare.withdraw.confirm")}
                loading={busy}
                onPress={withdraw}
              />
              <Button
                block
                variant="secondary"
                label={t("eventServices.compare.withdraw.keep")}
                onPress={() => setWithdrawing(false)}
              />
            </View>
          }
        >
          <Text role="body" tone="muted">
            {t("eventServices.compare.withdraw.body")}
          </Text>
        </BottomSheet>
      </Screen>
      {quote && open ? (
        <StickyActionBar
          price={t("eventServices.compare.bar", { amount: money(quote.deposit, language) })}
          summary={t("eventServices.compare.barSub")}
          label={t("eventServices.compare.accept")}
          onPress={accept}
          loading={busy}
        />
      ) : null}
    </View>
  );
}

/** A vendor with no quote to accept: who it is and why (waiting, cannot take it, expired, not chosen). */
function OtherRow({ row }: { row: AnswerRow }) {
  const { t } = useApp();
  const { vendor, state } = row;
  const sub =
    state === "waiting"
      ? vendor.status === "NEW"
        ? t("eventServices.compare.waitingNoTime", { name: vendor.vendorName })
        : undefined
      : state === "declined"
        ? t("eventServices.compare.declined", { name: vendor.vendorName })
        : state === "expired"
          ? t("eventServices.compare.expired", { name: vendor.vendorName })
          : state === "choseOther"
            ? t("eventServices.compare.choseOther")
            : undefined;
  return (
    <View
      accessible
      accessibilityLabel={[vendor.vendorName, t(`eventServices.state.${state}`), sub].filter(Boolean).join(", ")}
      style={{
        minHeight: layout.rowMinHeight,
        paddingVertical: layout.rowPaddingY,
        paddingHorizontal: layout.gutter,
        flexDirection: "row",
        alignItems: "center",
        gap: space[3],
      }}
    >
      <View style={{ flex: 1, gap: space[1] }}>
        <Text role="body">{vendor.vendorName}</Text>
        {sub ? (
          <Text role="bodySmall" tone="muted">
            {sub}
          </Text>
        ) : null}
      </View>
      <StatusLabel tone={ANSWER_TONE[state]} label={t(`eventServices.state.${state}`)} />
    </View>
  );
}
