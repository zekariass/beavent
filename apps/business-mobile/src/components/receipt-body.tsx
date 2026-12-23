import type { Schemas } from "@beavent/api-client";
import { defaultDisplayPreferences, formatDualDate } from "@beavent/calendar";
import type { MessageKey } from "@beavent/i18n";
import { Divider, Text, useApp } from "@beavent/native";
import { radius, space } from "@beavent/ui";
import { calendarLanguage, price } from "@beavent/venue";
import { View } from "react-native";

import { staffDualTime } from "@/lib/clock";

export type Receipt = Schemas["ReceiptView"];

/** The receipt itself (plan 4.3): who sold, the number and time, the lines, tax, total and how it was paid. */
export function ReceiptBody({ receipt }: { receipt: Receipt }) {
  const { t, language, colors } = useApp();
  const money = (minor: number) => price(minor, receipt.currency, language);
  const prefs = defaultDisplayPreferences(calendarLanguage(language), receipt.timezone);
  const issued = new Date(receipt.issuedAt);
  const date = formatDualDate(issued, prefs, { year: true });
  const time = staffDualTime(issued, prefs);
  const methodLabel = (method: string, name: string) => {
    const key = `receipt.method.${method}` as MessageKey;
    const text = t(key);
    return text === key ? name : text;
  };
  const rows = receipt.lines.filter((l) => l.type !== "TIP");
  const tips = receipt.lines.filter((l) => l.type === "TIP");

  const line = (
    label: string,
    amount: string,
    tone: "default" | "muted" = "default",
    strong = false,
  ) => (
    <View style={{ flexDirection: "row", justifyContent: "space-between", gap: space[4] }}>
      <Text role={strong ? "bodyStrong" : "body"} tone={tone} style={{ flex: 1 }}>
        {label}
      </Text>
      <Text role={strong ? "bodyStrong" : "body"} tone={tone} numeric>
        {amount}
      </Text>
    </View>
  );
  const addressLine = [
    receipt.landmark,
    receipt.tin ? t("receipt.tin", { tin: receipt.tin }) : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const numberLine = [
    t("receipt.number", { number: receipt.number }),
    t("receipt.order", { number: receipt.orderNumber }),
  ].join(" · ");

  return (
    <View
      style={{
        padding: space[4],
        gap: space[3],
        borderRadius: radius.lg,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surfaceRaised,
      }}
    >
      <View style={{ gap: space[1] }}>
        <Text role="headline" accessibilityRole="header">
          {receipt.business}
        </Text>
        {receipt.location && receipt.location !== receipt.business ? (
          <Text role="bodySmall" tone="muted">
            {receipt.location}
          </Text>
        ) : null}
        {addressLine ? (
          <Text role="caption" tone="muted" numeric>
            {addressLine}
          </Text>
        ) : null}
        {receipt.phone ? (
          <Text role="caption" tone="muted" numeric>
            {receipt.phone}
          </Text>
        ) : null}
        <Text role="caption" tone="muted" numeric>
          {numberLine}
        </Text>
        <Text role="caption" tone="muted" numeric>
          {[`${date.primary}, ${time.primary}`, date.secondary ? `${date.secondary}` : null]
            .filter(Boolean)
            .join(" · ")}
        </Text>
        {receipt.customer ? (
          <Text role="caption" tone="muted">
            {t("receipt.customer", { name: receipt.customer })}
          </Text>
        ) : null}
      </View>

      <View>
        {rows.map((l) => (
          <View key={`${l.description}-${l.unitMinor}-${l.quantity}`}>
            <Divider inset={0} />
            <View style={{ paddingVertical: space[3] }}>
              {line(
                `${l.description}${l.quantity > 1 ? ` × ${l.quantity}` : ""}`,
                money(l.unitMinor * l.quantity),
              )}
            </View>
          </View>
        ))}
        {receipt.discountMinor > 0 ? (
          <View>
            <Divider inset={0} />
            <View style={{ paddingVertical: space[3] }}>
              {line(t("receipt.discount"), `−${money(receipt.discountMinor)}`)}
            </View>
          </View>
        ) : null}
        {tips.map((l, i) => (
          <View key={`tip${i}`}>
            <Divider inset={0} />
            <View style={{ paddingVertical: space[3] }}>
              {line(`${t("receipt.tipLine")} · ${l.description}`, money(l.totalMinor))}
            </View>
          </View>
        ))}
        {receipt.taxes.map((x) => (
          <View key={`${x.code}${x.rate}`}>
            <Divider inset={0} />
            <View style={{ paddingVertical: space[3] }}>
              {line(
                t(receipt.pricesIncludeTax ? "receipt.tax.included" : "receipt.tax.added", {
                  code: x.code,
                  rate: `${Math.round(x.rate * 10000) / 100} %`,
                }),
                money(x.taxMinor),
                "muted",
              )}
            </View>
          </View>
        ))}
        <Divider inset={0} />
        <View style={{ paddingVertical: space[3] }}>
          {line(t("receipt.total"), money(receipt.totalMinor), "default", true)}
        </View>
        {receipt.tenders.map((x, i) => (
          <View key={`pay${i}`}>
            <Divider inset={0} />
            <View style={{ paddingVertical: space[3] }}>
              {line(methodLabel(x.method, x.name), money(x.amountMinor))}
            </View>
          </View>
        ))}
        <Divider inset={0} />
      </View>
      <Text role="caption" tone="muted">
        {t("receipt.thanks")}
      </Text>
    </View>
  );
}
