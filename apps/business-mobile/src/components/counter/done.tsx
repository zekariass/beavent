import type { Schemas } from "@beavent/api-client";
import { Button, Divider, Text, useApp } from "@beavent/native";
import { space } from "@beavent/ui";
import { price } from "@beavent/venue";
import { useRouter } from "expo-router";
import { View } from "react-native";

import type { MessageKey } from "@beavent/i18n";

/** How a payment method is named: its translated label, else the name the API gives it. */
export function useMethodLabel() {
  const { t } = useApp();
  return (m: string) => {
    const key = `counter.checkout.method.${m}` as MessageKey;
    const text = t(key);
    return text === key ? m : text;
  };
}

/** The finished sale: paid, the change to give back, what was paid how, and the receipt. */
export function DoneView({
  done,
  onClose,
  closeLabel,
}: {
  done: Schemas["CheckoutDone"];
  onClose: () => void;
  closeLabel: string;
}) {
  const { t, language } = useApp();
  const router = useRouter();
  const methodLabel = useMethodLabel();
  const money = (minor: number) => price(minor, done.currency, language);
  const rows: [string, number][] = [[t("counter.checkout.total"), done.totalMinor]];
  if (done.discountMinor > 0) rows.push([t("counter.checkout.discount.row"), -done.discountMinor]);
  if (done.paidOnlineMinor > 0) rows.push([t("counter.checkout.paidOnline"), done.paidOnlineMinor]);
  if (done.tipMinor > 0) rows.push([t("counter.checkout.tip"), done.tipMinor]);
  for (const x of done.tenders) rows.push([methodLabel(x.method), x.amountMinor]);
  return (
    <View style={{ gap: space[4] }}>
      <Text role="title2" accessibilityRole="header">
        {t("counter.checkout.done")} ·{" "}
        {t("counter.checkout.receipt", { number: done.receiptNumber })}
      </Text>
      {done.changeMinor > 0 ? (
        <Text role="title1" numeric>
          {t("counter.checkout.giveChange", { amount: money(done.changeMinor) })}
        </Text>
      ) : null}
      <View>
        {rows.map(([label, amount], k) => (
          <View key={k}>
            <Divider inset={0} />
            <View
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                gap: space[4],
                paddingVertical: space[3],
              }}
            >
              <Text role="body">{label}</Text>
              <Text role="body" numeric>
                {amount < 0 ? `−${money(-amount)}` : money(amount)}
              </Text>
            </View>
          </View>
        ))}
        <Divider inset={0} />
      </View>
      <Button
        block
        label={t("receipt.open")}
        onPress={() => router.push(`/receipt/${done.orderId}`)}
      />
      <Button block variant="secondary" label={closeLabel} onPress={onClose} />
    </View>
  );
}
