import {
  ActionBar,
  Banner,
  Chip,
  Icon,
  Screen,
  Text,
  TextField,
  useApp,
  useToast,
} from "@beavent/native";
import { localized, parsePhone } from "@beavent/i18n";
import { radius, space } from "@beavent/ui";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";

import { eventWhen } from "@/wallet/format.ts";
import { usePass } from "@/wallet/use-pass.ts";
import { refusalOf, type Way } from "@/wallet/give.ts";

/**
 * Give a ticket to someone else (E-13): a phone number or an email address, then one message with a link the other person
 * opens to accept. Until they do the ticket is still the sender's and its code works. Nothing here ever sees the new
 * code. With no connection the button says so instead of failing.
 */
export default function GiveTicketScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, language, api, display, colors } = useApp();
  const router = useRouter();
  const toast = useToast();
  const pass = usePass(id);
  const [way, setWay] = useState<Way>("phone");
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState(false);

  async function send() {
    setBusy(true);
    setError(null);
    setOffline(false);
    try {
      const phone = way === "phone" ? parsePhone(value) : null;
      if (phone && !phone.ok) {
        setError(t("events.transfer.error.phone"));
        return;
      }
      const to = phone?.ok ? { phone: phone.e164 } : { email: value.trim() };
      const { data, error: problem } = await api.POST("/v1/me/tickets/{ticketId}/transfers", {
        params: { path: { ticketId: id } },
        body: { ...to, language: language === "am" ? "am" : "en" },
      });
      if (data) {
        // The pass refreshes when it comes back into view and shows the waiting offer.
        toast.show(t("events.transfer.sentToast", { to: value.trim() }));
        router.back();
        return;
      }
      const refusal = refusalOf(problem, way);
      setError("key" in refusal ? t(refusal.key) : refusal.text);
    } catch {
      setOffline(true);
    } finally {
      setBusy(false);
    }
  }

  const ticket = pass.entry?.ticket;
  const summary = ticket
    ? {
        title: `${localized(ticket.ticketType.name, language)} · ${ticket.serial}`,
        detail: `${eventWhen(ticket.event, display).date.primary} · ${ticket.event.title}`,
      }
    : null;

  return (
    <View style={{ flex: 1 }}>
      <Screen edges={[]}>
        <Stack.Screen options={{ title: t("wallet.give.title") }} />
        <View style={{ gap: space[2] }}>
          <Text role="headline" accessibilityRole="header">
            {t("events.transfer.title")}
          </Text>
          <Text role="body" tone="muted">
            {t("events.transfer.intro")}
          </Text>
        </View>
        {summary ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: space[3] }}>
            <View
              style={{
                width: 40,
                height: 40,
                borderRadius: radius.full,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: colors.primarySubtle,
              }}
            >
              <Icon name="ticket" tone="primary" />
            </View>
            <View style={{ flex: 1, gap: space[1] }}>
              <Text role="body">{summary.title}</Text>
              <Text role="bodySmall" tone="muted">
                {summary.detail}
              </Text>
            </View>
          </View>
        ) : null}
        <View style={{ gap: space[4] }}>
          <View style={{ flexDirection: "row", gap: space[2] }}>
            {(["phone", "email"] as const).map((w) => (
              <Chip
                key={w}
                label={t(w === "phone" ? "events.transfer.byPhone" : "events.transfer.byEmail")}
                selected={way === w}
                onPress={() => {
                  setWay(w);
                  setValue("");
                  setError(null);
                }}
              />
            ))}
          </View>
          <TextField
            label={t(way === "phone" ? "events.transfer.phone" : "events.transfer.email")}
            helper={way === "phone" ? t("events.transfer.phoneHint") : undefined}
            error={error}
            value={value}
            onChangeText={setValue}
            keyboardType={way === "phone" ? "phone-pad" : "email-address"}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            maxLength={254}
            returnKeyType="send"
            onSubmitEditing={() => value.trim() && void send()}
          />
          {offline ? <Banner tone="info">{t("events.transfer.offline")}</Banner> : null}
        </View>
      </Screen>
      <ActionBar
        primary={{
          label: t("events.transfer.send"),
          loading: busy,
          disabled: !value.trim(),
          onPress: () => void send(),
        }}
        secondary={{ label: t("events.transfer.notNow"), onPress: () => router.back() }}
      />
    </View>
  );
}
