import type { Schemas } from "@beavent/api-client";
import { Icon, ScreenScroll, Text, useApp } from "@beavent/native";
import { radius, space } from "@beavent/ui";
import { price } from "@beavent/venue";
import { useRouter } from "expo-router";
import { View } from "react-native";

import type { MessageKey } from "@beavent/i18n";

import { ActionBar } from "@/components/action-bar";
import { Row, Rows } from "@/components/rows";

/** How a payment method is named: its translated label, else the name the API gives it. */
export function useMethodLabel() {
  const { t } = useApp();
  return (m: string) => {
    const key = `counter.checkout.method.${m}` as MessageKey;
    const text = t(key);
    return text === key ? m : text;
  };
}

/**
 * The finished sale (Figma B-CO-02): a success mark, "Paid" and the receipt number, the change to give back in a
 * panel, what was paid how, and the two next steps in the bar below. Render it inside a `Screen scroll={false}`.
 */
export function DoneView({
  done,
  onClose,
  closeLabel,
}: {
  done: Schemas["CheckoutDone"];
  onClose: () => void;
  closeLabel: string;
}) {
  const { t, language, colors } = useApp();
  const router = useRouter();
  const methodLabel = useMethodLabel();
  const money = (minor: number) => price(minor, done.currency, language);
  const rows: [string, number][] = [[t("counter.checkout.total"), done.totalMinor]];
  if (done.discountMinor > 0) rows.push([t("counter.checkout.discount.row"), -done.discountMinor]);
  if (done.paidOnlineMinor > 0) rows.push([t("counter.checkout.paidOnline"), done.paidOnlineMinor]);
  if (done.tipMinor > 0) rows.push([t("counter.checkout.tip"), done.tipMinor]);
  for (const x of done.tenders) rows.push([methodLabel(x.method), x.amountMinor]);
  return (
    <>
      <ScreenScroll top>
        <View style={{ alignItems: "center", gap: space[3], paddingTop: space[6] }}>
          <View
            style={{
              width: 72,
              height: 72,
              borderRadius: radius.full,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: colors.successSubtle,
            }}
          >
            <Icon name="success" size="lg" tone="success" />
          </View>
          <Text role="headline" accessibilityRole="header">
            {t("counter.checkout.done")}
          </Text>
          <Text role="bodySmall" tone="muted" numeric>
            {t("counter.checkout.receipt", { number: done.receiptNumber })}
          </Text>
        </View>
        {done.changeMinor > 0 ? (
          <View
            accessible
            style={{
              alignItems: "center",
              gap: space[1],
              padding: space[4],
              borderRadius: radius.lg,
              backgroundColor: colors.successSubtle,
            }}
          >
            <Text role="label" tone="success">
              {t("counter.checkout.giveChangeLabel")}
            </Text>
            <Text role="display" numeric>
              {money(done.changeMinor)}
            </Text>
          </View>
        ) : null}
        <Rows>
          {rows.map(([label, amount], k) => (
            <Row
              key={k}
              title={label}
              trailing={amount < 0 ? `−${money(-amount)}` : money(amount)}
              trailingTone="strong"
            />
          ))}
        </Rows>
      </ScreenScroll>
      <ActionBar
        secondary={{
          label: t("receipt.open"),
          onPress: () => router.push(`/receipt/${done.orderId}`),
        }}
        primary={{ label: closeLabel, onPress: onClose }}
      />
    </>
  );
}
