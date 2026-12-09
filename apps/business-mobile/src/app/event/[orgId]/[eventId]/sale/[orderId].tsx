import type { Schemas } from "@beavent/api-client";
import { localized, type MessageKey } from "@beavent/i18n";
import {
  Banner,
  Button,
  Divider,
  Screen,
  Section,
  SkeletonRows,
  Text,
  useApp,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { price } from "@beavent/venue";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";

import { useAccess } from "@/access/provider";
import { Line } from "@/components/line";
import { ReceiptBody } from "@/components/receipt-body";
import { useLoaded } from "@/hooks/use-loaded";
import { whenOf } from "@/lib/when";
import { orgCan } from "@/logic/access";

type Sale = Schemas["BoxOfficeSold"];
type Receipt = Schemas["ReceiptView"];

/**
 * One box office sale (plan 7.5): the order, the tickets and their state, the receipt (shown, and sent to the buyer's
 * phone) and, for people who may give money back, the refund. The QR texts are not here: they are shown once, when the
 * tickets are sold (a lost answer returns them by selling again with the same key).
 */
export default function SaleScreen() {
  const { orgId, eventId, orderId, d } = useLocalSearchParams<{
    orgId: string;
    eventId: string;
    orderId: string;
    d?: string;
  }>();
  const { api, t, language, display } = useApp();
  const router = useRouter();
  const { value } = useAccess();
  const [via, setVia] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [loaded, reload] = useLoaded(
    useCallback(async (): Promise<
      { sale: Sale; receipt: Receipt | null } | "error" | "forbidden" | null
    > => {
      try {
        const base = { params: { path: { orgId, eventId, orderId } } };
        const sale = await api.GET(
          "/v1/orgs/{orgId}/events/{eventId}/box-office/sales/{orderId}",
          base,
        );
        if (!sale.data) return sale.response.status === 403 ? "forbidden" : "error";
        // A free sale has no receipt: the answer is simply missing.
        const receipt = sale.data.receiptNumber
          ? await api.GET(
              "/v1/orgs/{orgId}/events/{eventId}/box-office/sales/{orderId}/receipt",
              base,
            )
          : null;
        return { sale: sale.data, receipt: receipt?.data ?? null };
      } catch {
        return "error";
      }
    }, [api, orgId, eventId, orderId]),
  );

  const title = <Stack.Screen options={{ title: t("door.sale.title") }} />;
  if (loaded === null)
    return (
      <Screen edges={[]}>
        {title}
        <SkeletonRows count={5} />
      </Screen>
    );
  if (loaded === "forbidden")
    return (
      <Screen edges={[]}>
        {title}
        <Banner tone="warning">{t("door.day.forbidden")}</Banner>
      </Screen>
    );
  if (loaded === "error")
    return (
      <Screen edges={[]}>
        {title}
        <Banner tone="danger">{t("door.sale.error")}</Banner>
        <Button block variant="secondary" label={t("action.retry")} onPress={reload} />
      </Screen>
    );

  const { sale, receipt } = loaded;
  const money = (minor: number) => price(minor, sale.currency, language);
  const when = whenOf(sale.soldAt, display, sale.timezone);
  const member =
    value.state === "ready" ? value.access.memberships.find((m) => m.orgId === orgId) : undefined;
  const mayRefund = !!member && orgCan(member, "refunds.create");
  const anyValid = sale.tickets.some((x) => x.status === "VALID");

  async function send() {
    setBusy(true);
    setError(null);
    try {
      const { data, error: problem } = await api.POST(
        "/v1/orgs/{orgId}/events/{eventId}/box-office/sales/{orderId}/receipt/send",
        { params: { path: { orgId, eventId, orderId } } },
      );
      if (data) setVia(data.via);
      else
        setError(
          (problem as { code?: string } | undefined)?.code === "CONFLICT"
            ? t("receipt.noContact")
            : t("error.generic"),
        );
    } catch {
      setError(t("error.offline"));
    }
    setBusy(false);
  }

  return (
    <Screen edges={[]}>
      {title}
      <View style={{ gap: space[1] }}>
        <Text role="title1" accessibilityRole="header" numeric>
          {sale.orderNumber}
        </Text>
        <Text role="body" numeric>
          {sale.totalMinor > 0 ? money(sale.totalMinor) : t("door.sell.free")} · {when.line}
        </Text>
        {sale.cashTenderedMinor > 0 ? (
          <Text role="caption" tone="muted" numeric>
            {t("door.sale.cash", {
              cash: money(sale.cashTenderedMinor),
              change: money(sale.changeMinor),
            })}
          </Text>
        ) : null}
      </View>

      <Section title={t("door.sale.tickets")}>
        <View>
          {sale.tickets.map((x) => (
            <Line
              key={x.id}
              label={x.serial}
              caption={[localized(x.ticketType.name, language), x.holderName ?? ""]
                .filter(Boolean)
                .join(" · ")}
              value={t(`events.ops.status.${x.status}` as MessageKey)}
              tone={x.status === "VALID" ? "default" : "muted"}
            />
          ))}
          <Divider inset={0} />
        </View>
      </Section>

      {receipt ? (
        <Section title={t("door.sale.receipt")}>
          <ReceiptBody receipt={receipt} />
        </Section>
      ) : null}

      {via ? <Banner tone="success">{t(`receipt.sent.${via}` as MessageKey)}</Banner> : null}
      {error ? <Banner tone="danger">{error}</Banner> : null}
      {receipt ? (
        <Button
          block
          variant="secondary"
          loading={busy}
          label={t("receipt.send")}
          onPress={() => void send()}
        />
      ) : null}
      {mayRefund && anyValid && sale.totalMinor > 0 ? (
        <Button
          block
          variant="secondary"
          label={t("refund.title")}
          onPress={() =>
            router.push(`/event/${orgId}/${eventId}/sale/${orderId}/refund${d ? `?d=${d}` : ""}`)
          }
        />
      ) : null}
    </Screen>
  );
}
