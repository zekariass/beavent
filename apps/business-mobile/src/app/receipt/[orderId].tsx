import type { Schemas } from "@beavent/api-client";
import { defaultDisplayPreferences, formatDualDate, formatDualTime } from "@beavent/calendar";
import type { MessageKey } from "@beavent/i18n";
import { Banner, Button, Divider, Screen, SkeletonRows, Text, useApp } from "@beavent/native";
import { space } from "@beavent/ui";
import { calendarLanguage, price } from "@beavent/venue";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";

import { useLoaded } from "@/hooks/use-loaded";
import { useWorkspace } from "@/hooks/use-workspace";

type Receipt = Schemas["ReceiptView"];

/** A sale's receipt for the front desk (plan 4.3): shown, and sent to the customer by text message or email. */
export default function ReceiptScreen() {
  const { orderId } = useLocalSearchParams<{ orderId: string }>();
  const { api, t, language } = useApp();
  const workspace = useWorkspace();
  const router = useRouter();
  const [via, setVia] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [receipt, load] = useLoaded(
    useCallback(async (): Promise<Receipt | "error" | null> => {
      if (workspace.state !== "ready") return null;
      const { data } = await api.GET("/v1/orgs/{orgId}/orders/{orderId}/receipt", {
        params: { path: { orgId: workspace.orgId, orderId: orderId! } },
      });
      return data ?? "error";
    }, [api, workspace, orderId]),
  );

  const title = <Stack.Screen options={{ title: t("receipt.title") }} />;
  if (workspace.state !== "ready" || receipt === null)
    return (
      <Screen edges={[]}>
        {title}
        <SkeletonRows count={5} />
      </Screen>
    );
  if (receipt === "error")
    return (
      <Screen edges={[]}>
        {title}
        <Banner tone="danger">{t("error.generic")}</Banner>
        <Button block variant="secondary" label={t("action.retry")} onPress={load} />
      </Screen>
    );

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

  const send = async () => {
    setBusy(true);
    setError(null);
    const { data, error: problem } = await api.POST(
      "/v1/orgs/{orgId}/orders/{orderId}/receipt/send",
      { params: { path: { orgId: workspace.orgId, orderId: orderId! } } },
    );
    setBusy(false);
    if (data) setVia(data.via);
    else
      setError(
        (problem as { code?: string } | undefined)?.code === "CONFLICT"
          ? t("receipt.noContact")
          : t("error.generic"),
      );
  };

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
    <Screen edges={[]}>
      {title}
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

      {via ? <Banner tone="success">{t(`receipt.sent.${via}` as MessageKey)}</Banner> : null}
      {error ? <Banner tone="danger">{error}</Banner> : null}
      <Button block variant="secondary" loading={busy} label={t("receipt.send")} onPress={send} />
      <Button
        block
        variant="secondary"
        label={t("refund.title")}
        onPress={() => router.push(`/refund/${orderId}`)}
      />
    </Screen>
  );
}
