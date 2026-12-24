import type { Schemas } from "@beavent/api-client";
import { Banner, Button, TextField, useApp } from "@beavent/native";
import { space } from "@beavent/ui";
import { price } from "@beavent/venue";
import { useState } from "react";
import { View } from "react-native";

import { tenderProblem } from "@/lib/gift-cards";

/**
 * Paying part or all of the deposit with a gift card, or with credit the person has with the business (the web's payment
 * page does the same, plan 3.8). What the card cannot cover is still paid on the provider's page; the booking is confirmed
 * once all of it is paid. A card that does not work is never described: unknown, spent, expired and another business's
 * read the same. `onApplied` gets the booking as it stands afterwards.
 */
export function UseGiftCard({
  appointmentId,
  payment,
  busy,
  onApplied,
}: {
  appointmentId: string;
  payment: Schemas["PaymentStatus"];
  /** Something else is in progress (the payment page was asked for): nothing here starts. */
  busy: boolean;
  onApplied: (appointment: Schemas["AppointmentDetail"]) => void;
}) {
  const { api, t, language } = useApp();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const balance = payment.balanceMinor ?? 0;

  async function tender(kind: "GIFT_CARD" | "BALANCE") {
    setWorking(true);
    setError(null);
    try {
      const { data, error: problem } = await api.POST(
        "/v1/me/appointments/{appointmentId}/payment/tender",
        {
          params: { path: { appointmentId } },
          body: kind === "GIFT_CARD" ? { kind, code: code.trim() } : { kind },
        },
      );
      if (data) {
        setCode("");
        setOpen(false);
        onApplied(data);
      } else setError(t(tenderProblem(problem)));
    } catch {
      setError(t("error.offline"));
    } finally {
      setWorking(false);
    }
  }

  return (
    <View style={{ gap: space[3], alignItems: "flex-start" }}>
      {error ? (
        <View style={{ alignSelf: "stretch" }}>
          <Banner tone="danger">{error}</Banner>
        </View>
      ) : null}
      {balance > 0 ? (
        <Button
          variant="secondary"
          label={t("giftcards.use.balance", {
            amount: price(Math.min(balance, payment.dueNowMinor), payment.currency, language),
          })}
          disabled={busy || working}
          onPress={() => void tender("BALANCE")}
        />
      ) : null}
      {open ? (
        <View style={{ gap: space[3], alignSelf: "stretch" }}>
          <TextField
            label={t("giftcards.use.code")}
            value={code}
            onChangeText={setCode}
            autoCapitalize="characters"
            autoCorrect={false}
            autoComplete="off"
            maxLength={40}
            returnKeyType="done"
            onSubmitEditing={() => code.trim() && void tender("GIFT_CARD")}
          />
          <View style={{ flexDirection: "row", gap: space[3] }}>
            <Button
              variant="secondary"
              label={t("giftcards.use.apply")}
              loading={working}
              disabled={busy || code.trim() === ""}
              onPress={() => void tender("GIFT_CARD")}
            />
            <Button
              variant="tertiary"
              label={t("giftcards.use.dismiss")}
              disabled={working}
              onPress={() => {
                setOpen(false);
                setError(null);
              }}
            />
          </View>
        </View>
      ) : (
        <Button
          flush
          variant="tertiary"
          label={t("giftcards.use.title")}
          disabled={busy}
          onPress={() => setOpen(true)}
        />
      )}
    </View>
  );
}
