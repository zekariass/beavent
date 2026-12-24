import type { Schemas } from "@beavent/api-client";
import { parsePhone, problemMessage } from "@beavent/i18n";
import { minorFromInput } from "@beavent/money";
import {
  ActionBar,
  Banner,
  Button,
  Chip,
  EmptyState,
  Screen,
  Section,
  SkeletonRows,
  Text,
  TextField,
  useApp,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { addDays, price, todayIn } from "@beavent/venue";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Linking, View } from "react-native";

import { DatePickerSheet } from "@/components/vendors/date-picker";
import { giftCardProblem, purchaseBody } from "@/lib/gift-cards";
import { dualDayLine } from "@/vendors/model";

type Load =
  | { state: "loading" }
  | { state: "error" }
  | { state: "missing" }
  | { state: "unavailable"; venue: Schemas["Venue"] }
  | { state: "ready"; venue: Schemas["Venue"]; offer: Schemas["GiftCardOffer"] };

/**
 * Buying a gift card from a place (the web's gift-card page): an amount from the business's presets or another amount
 * inside its limits, who it is for, a message and the day to send it; then the payment page, like any purchase. The card
 * reaches the person by text message once the payment is confirmed (the buyer, when no phone number is given). Signed out,
 * the one action is to sign in (DD10).
 */
export default function GiftCardsScreen() {
  const { business, location } = useLocalSearchParams<{ business: string; location: string }>();
  const { api, t } = useApp();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const venue = await api.GET("/v1/public/venues/{businessSlug}/{locationSlug}", {
          params: { path: { businessSlug: business!, locationSlug: location! } },
        });
        if (cancelled) return;
        if (!venue.data)
          return setLoad({ state: venue.response.status === 404 ? "missing" : "error" });
        const offer = await api.GET("/v1/public/locations/{locationId}/gift-cards", {
          params: { path: { locationId: venue.data.locationId } },
        });
        if (cancelled) return;
        if (!offer.data) return setLoad({ state: "error" });
        setLoad(
          offer.data.available
            ? { state: "ready", venue: venue.data, offer: offer.data }
            : { state: "unavailable", venue: venue.data },
        );
      } catch {
        if (!cancelled) setLoad({ state: "error" });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [api, business, location, attempt]);

  const title =
    load.state === "ready" || load.state === "unavailable" ? load.venue.businessName : "";
  const header = <Stack.Screen options={{ title: t("giftcards.buy.link") }} />;
  if (load.state === "loading")
    return (
      <Screen edges={[]}>
        {header}
        <SkeletonRows count={4} />
      </Screen>
    );
  if (load.state === "missing")
    return (
      <Screen edges={[]}>
        {header}
        <EmptyState title={t("venue.notFound")} />
      </Screen>
    );
  if (load.state === "error")
    return (
      <Screen edges={[]}>
        {header}
        <EmptyState
          title={t("venue.error")}
          action={{
            label: t("action.retry"),
            onPress: () => {
              setLoad({ state: "loading" });
              setAttempt((n) => n + 1);
            },
          }}
        />
      </Screen>
    );
  if (load.state === "unavailable")
    return (
      <Screen edges={[]}>
        {header}
        <EmptyState title={t("giftcards.buy.unavailable")} body={title} />
      </Screen>
    );
  return <GiftCardForm venue={load.venue} offer={load.offer} />;
}

function GiftCardForm({
  venue,
  offer,
}: {
  venue: Schemas["Venue"];
  offer: Schemas["GiftCardOffer"];
}) {
  const { api, t, language, signedIn } = useApp();
  const router = useRouter();
  const currency = offer.currency ?? "ETB";
  const money = (minor: number) => price(minor, currency, language);
  const [preset, setPreset] = useState<number | "other">(offer.presetsMinor[0] ?? "other");
  const [other, setOther] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [message, setMessage] = useState("");
  const [sendOn, setSendOn] = useState<string | undefined>(undefined);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [payUrl, setPayUrl] = useState<string | null>(null);
  const today = todayIn(venue.timezone);

  const amount = preset === "other" ? minorFromInput(other, currency) : preset;
  const inRange =
    amount !== null &&
    amount > 0 &&
    amount >= (offer.minMinor ?? 1) &&
    amount <= (offer.maxMinor ?? Number.MAX_SAFE_INTEGER);
  const phoneProblem = phone.trim() !== "" && !parsePhone(phone).ok;

  async function pay() {
    if (amount === null || !inRange) return;
    const recipient = phone.trim() ? parsePhone(phone) : null;
    if (recipient && !recipient.ok) {
      setError(t("giftcards.buy.invalid"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { data, error: problem } = await api.POST("/v1/me/gift-cards/purchases", {
        body: purchaseBody({
          locationId: venue.locationId,
          amountMinor: amount,
          name,
          phoneE164: recipient?.ok ? recipient.e164 : undefined,
          message,
          sendOn,
        }),
      });
      if (data) {
        setPayUrl(data.payUrl);
        await Linking.openURL(data.payUrl).catch(() => undefined);
      } else {
        const own = giftCardProblem(problem);
        setError(own ? t(own) : problemMessage(problem, t, { language }));
      }
    } catch {
      setError(t("giftcards.buy.offline"));
    } finally {
      setBusy(false);
    }
  }

  if (payUrl)
    return (
      <Screen edges={[]}>
        <Stack.Screen options={{ title: t("giftcards.buy.link") }} />
        <View style={{ gap: space[2] }}>
          <Text role="title1" accessibilityRole="header" accessibilityLiveRegion="polite">
            {t("giftcards.buy.opened.title")}
          </Text>
          <Text role="body" tone="muted">
            {t("giftcards.buy.opened.body", { business: venue.businessName })}
          </Text>
        </View>
        <View style={{ gap: space[3] }}>
          <Button
            block
            variant="secondary"
            label={t("giftcards.buy.opened.again")}
            onPress={() => void Linking.openURL(payUrl).catch(() => undefined)}
          />
          <Button block label={t("giftcards.buy.opened.done")} onPress={() => router.back()} />
        </View>
      </Screen>
    );

  return (
    <View style={{ flex: 1 }}>
      <Screen edges={[]}>
        <Stack.Screen options={{ title: t("giftcards.buy.link") }} />
        <View style={{ gap: space[2] }}>
          <Text role="headline" accessibilityRole="header">
            {t("giftcards.buy.title", { business: venue.businessName })}
          </Text>
          <Text role="body" tone="muted">
            {t("giftcards.buy.intro", { business: venue.businessName })}
          </Text>
        </View>

        <Section title={t("giftcards.buy.amount")}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[2] }}>
            {offer.presetsMinor.map((minor) => (
              <Chip
                key={minor}
                label={money(minor)}
                selected={preset === minor}
                onPress={() => setPreset(minor)}
              />
            ))}
            <Chip
              label={t("giftcards.buy.other")}
              selected={preset === "other"}
              onPress={() => setPreset("other")}
            />
          </View>
          {preset === "other" ? (
            <TextField
              label={t("giftcards.buy.other")}
              value={other}
              onChangeText={setOther}
              keyboardType="decimal-pad"
              error={other.trim() !== "" && !inRange ? t("giftcards.buy.invalid") : null}
            />
          ) : null}
          {offer.minMinor != null && offer.maxMinor != null ? (
            <Text role="caption" tone="muted">
              {t("giftcards.buy.range", { min: money(offer.minMinor), max: money(offer.maxMinor) })}
              {offer.validityMonths
                ? ` ${t("giftcards.buy.validity", { months: offer.validityMonths })}`
                : ""}
            </Text>
          ) : null}
        </Section>

        <View style={{ gap: space[4] }}>
          <TextField
            label={t("giftcards.buy.recipientName")}
            value={name}
            onChangeText={setName}
            maxLength={120}
            autoComplete="off"
          />
          <TextField
            label={t("giftcards.buy.recipientPhone")}
            value={phone}
            onChangeText={setPhone}
            keyboardType="phone-pad"
            autoComplete="off"
            error={phoneProblem ? t("giftcards.buy.invalid") : null}
          />
          <TextField
            label={t("giftcards.buy.message")}
            value={message}
            onChangeText={setMessage}
            maxLength={500}
            multiline
          />
          <View style={{ gap: space[2], alignItems: "flex-start" }}>
            <Text role="label">{t("giftcards.buy.deliverAt")}</Text>
            <View style={{ flexDirection: "row", gap: space[2], flexWrap: "wrap" }}>
              <Button
                variant="secondary"
                size="sm"
                icon="calendarDays"
                label={sendOn ? dualDayLine(sendOn, language) : t("giftcards.buy.deliverNow")}
                onPress={() => setPicking(true)}
              />
              {sendOn ? (
                <Button
                  variant="tertiary"
                  size="sm"
                  label={t("giftcards.buy.deliverNow")}
                  onPress={() => setSendOn(undefined)}
                />
              ) : null}
            </View>
          </View>
        </View>

        {error ? <Banner tone="danger">{error}</Banner> : null}
        {!signedIn ? <Text role="body">{t("giftcards.buy.signIn")}</Text> : null}
        <DatePickerSheet
          key={`send-${picking}`}
          visible={picking}
          title={t("giftcards.buy.deliverAt")}
          value={sendOn}
          min={addDays(today, 1)}
          max={addDays(today, 365)}
          onPick={(day) => {
            setSendOn(day);
            setPicking(false);
          }}
          onClear={() => {
            setSendOn(undefined);
            setPicking(false);
          }}
          onClose={() => setPicking(false)}
        />
      </Screen>
      <ActionBar
        primary={
          signedIn
            ? {
                label: t("giftcards.buy.pay"),
                loading: busy,
                disabled: !inRange || phoneProblem,
                onPress: () => void pay(),
              }
            : { label: t("nav.signIn"), onPress: () => router.push("/sign-in") }
        }
      />
    </View>
  );
}
