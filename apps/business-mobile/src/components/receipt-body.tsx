import type { Schemas } from "@beavent/api-client";
import { defaultDisplayPreferences, formatDualDate, formatDualTime } from "@beavent/calendar";
import type { MessageKey } from "@beavent/i18n";
import { Divider, Text, useApp } from "@beavent/native";
import { space } from "@beavent/ui";
import { calendarLanguage, price } from "@beavent/venue";
import { View } from "react-native";

export type Receipt = Schemas["ReceiptView"];

/** The receipt itself (plan 4.3): who sold, the number and time, the lines, tax, total and how it was paid. */
export function ReceiptBody({ receipt }: { receipt: Receipt }) {
  const { t, language } = useApp();
  const money = (minor: number) => price(minor, receipt.currency, language);
  const prefs = defaultDisplayPreferences(calendarLanguage(language), receipt.timezone);
  const issued = new Date(receipt.issuedAt);
  const date = formatDualDate(issued, prefs, { year: true });
  const time = formatDualTime(issued, prefs);
  const methodLabel = (method: string, name: string) => {
    const key = `receipt.method.${method}` as MessageKey;
    const text = t(key);
    return text === key ? name : text;
  };
  const rows = receipt.lines.filter((l) => l.type !== "TIP");
  const tips = receipt.lines.filter((l) => l.type === "TIP");

  const line = (label: string, amount: string, tone: "default" | "muted" = "default") => (
    <View style={{ flexDirection: "row", justifyContent: "space-between", gap: space[4] }}>
      <Text role="body" tone={tone} style={{ flex: 1 }}>
        {label}
      </Text>
      <Text role="body" tone={tone} numeric>
        {amount}
      </Text>
    </View>
  );

  return (
    <>
      <View style={{ gap: space[1], alignItems: "center" }}>
        <Text role="title2" accessibilityRole="header">
          {receipt.business}
        </Text>
        {receipt.location && receipt.location !== receipt.business ? (
          <Text role="body">{receipt.location}</Text>
        ) : null}
        {receipt.landmark ? (
          <Text role="caption" tone="muted">
            {receipt.landmark}
          </Text>
        ) : null}
        {receipt.phone ? (
          <Text role="caption" tone="muted" numeric>
            {receipt.phone}
          </Text>
        ) : null}
        {receipt.tin ? (
          <Text role="caption" tone="muted" numeric>
            {t("receipt.tin", { tin: receipt.tin })}
          </Text>
        ) : null}
      </View>

      <View>
        <Divider inset={0} />
        <View style={{ paddingVertical: space[3], gap: space[1] }}>
          <Text role="labelStrong">{t("receipt.number", { number: receipt.number })}</Text>
          <Text role="body" numeric>
            {date.primary} · {time.primary}
          </Text>
          {date.secondary ? (
            <Text role="caption" tone="muted" numeric>
              {date.secondary} · {time.secondary}
            </Text>
          ) : null}
          <Text role="caption" tone="muted">
            {t("receipt.order", { number: receipt.orderNumber })}
            {receipt.customer ? ` · ${t("receipt.customer", { name: receipt.customer })}` : ""}
          </Text>
        </View>
        <Divider inset={0} />
      </View>

      <View style={{ gap: space[2] }}>
        {rows.map((l, i) => (
          <View key={i}>
            {line(
              `${l.description}${l.quantity > 1 ? ` × ${l.quantity}` : ""}`,
              money(l.unitMinor * l.quantity),
            )}
          </View>
        ))}
      </View>

      <View style={{ gap: space[1] }}>
        <Divider inset={0} />
        <View style={{ paddingTop: space[3], gap: space[1] }}>
          {receipt.discountMinor > 0
            ? line(t("receipt.discount"), `−${money(receipt.discountMinor)}`)
            : null}
          {tips.map((l, i) => (
            <View key={i}>
              {line(`${t("receipt.tipLine")} · ${l.description}`, money(l.totalMinor))}
            </View>
          ))}
          {receipt.taxes.map((x) => (
            <View key={`${x.code}${x.rate}`}>
              {line(
                t(receipt.pricesIncludeTax ? "receipt.tax.included" : "receipt.tax.added", {
                  code: x.code,
                  rate: `${Math.round(x.rate * 10000) / 100} %`,
                }),
                money(x.taxMinor),
                "muted",
              )}
            </View>
          ))}
          <View
            style={{ flexDirection: "row", justifyContent: "space-between", paddingTop: space[1] }}
          >
            <Text role="title2">{t("receipt.total")}</Text>
            <Text role="title2" numeric>
              {money(receipt.totalMinor)}
            </Text>
          </View>
        </View>
      </View>

      <View style={{ gap: space[1] }}>
        <Divider inset={0} />
        <View style={{ paddingTop: space[3], gap: space[1] }}>
          <Text role="label" tone="muted">
            {t("receipt.paidWith")}
          </Text>
          {receipt.tenders.map((x, i) => (
            <View key={i}>{line(methodLabel(x.method, x.name), money(x.amountMinor))}</View>
          ))}
        </View>
      </View>
      <Text role="body" tone="muted" style={{ textAlign: "center" }}>
        {t("receipt.thanks")}
      </Text>
    </>
  );
}
