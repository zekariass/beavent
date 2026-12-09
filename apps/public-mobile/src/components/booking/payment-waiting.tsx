import type { Schemas } from "@beavent/api-client";
import { Banner, Button, Text, useApp } from "@beavent/native";
import { radius, space } from "@beavent/ui";
import { price } from "@beavent/venue";
import { useEffect, useRef } from "react";
import { View } from "react-native";

import { clock, useCountdown } from "@/hooks/use-countdown";

/**
 * The deposit is unpaid (Figma B14 and ST7): what to pay and how long the time is held (a live countdown), the three
 * steps on the provider's page, and what can be done now. `FAILED` is the same screen with the reason and "try again".
 * The caller polls the payment while this shows; when the countdown ends it asks once more.
 */
export function PaymentWaiting({
  payment,
  busy,
  onPay,
  onCheck,
}: {
  payment: Schemas["PaymentStatus"];
  busy: boolean;
  onPay: () => void;
  onCheck: () => void;
}) {
  const { t, language, colors } = useApp();
  const failed = payment.state === "FAILED";
  const left = useCountdown(payment.expiresAt);
  const asked = useRef(false);
  useEffect(() => {
    // The hold ran out: the server decides what happens to the booking, so ask it once.
    if (left === 0 && !asked.current) {
      asked.current = true;
      onCheck();
    }
  }, [left, onCheck]);
  const amount = price(payment.dueNowMinor, payment.currency, language);
  const steps = [t("payment.step.open"), t("payment.step.approve"), t("payment.step.confirm")];
  return (
    <View style={{ gap: space[4] }}>
      <View style={{ gap: space[2] }}>
        <Text role="title1" accessibilityRole="header" accessibilityLiveRegion="polite">
          {failed ? t("payment.title.failed") : t("payment.title.pending")}
        </Text>
        <Text role="body" tone="muted">
          {failed ? t("payment.body.failed") : t("payment.body.stillWaiting")}
        </Text>
      </View>
      <View style={{ gap: space[1] }}>
        <Text role="label" tone="muted">
          {t("payment.amount")}
        </Text>
        <Text role="title1" numeric>
          {amount}
        </Text>
      </View>
      {left != null && left > 0 ? (
        <Banner tone="warning">{t("payment.held", { time: clock(left) })}</Banner>
      ) : null}
      {failed ? null : (
        <View style={{ gap: space[3] }}>
          {steps.map((label, k) => (
            <View key={label} style={{ flexDirection: "row", alignItems: "center", gap: space[3] }}>
              <View
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: radius.full,
                  borderWidth: 1,
                  borderColor: colors.borderStrong,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Text role="label" tone="muted" numeric>
                  {k + 1}
                </Text>
              </View>
              <Text role="body" style={{ flex: 1 }}>
                {label}
              </Text>
            </View>
          ))}
        </View>
      )}
      <View style={{ gap: space[3] }}>
        <Button
          block
          loading={busy}
          label={failed ? t("payment.tryAgain", { amount }) : t("payment.openPage")}
          onPress={onPay}
        />
        {failed ? null : (
          <Button
            block
            variant="secondary"
            disabled={busy}
            label={t("payment.checkAgain")}
            onPress={onCheck}
          />
        )}
      </View>
    </View>
  );
}
