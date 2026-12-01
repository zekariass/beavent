import type { Schemas } from "@beavent/api-client";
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

import { DoneView, useMethodLabel } from "@/components/counter/done";
import { PaymentSection, usePayment } from "@/components/counter/payment";
import { useLoaded } from "@/hooks/use-loaded";
import { useWorkspace } from "@/hooks/use-workspace";
import { problemText } from "@/lib/money";

type Sale = Schemas["SaleBill"];

/** Taking the payment for a walk-in sale: gift cards, the customer's credit, the cash and the change, then the receipt. */
export default function SalePaymentScreen() {
  const { orderId } = useLocalSearchParams<{ orderId: string }>();
  const { api, t } = useApp();
  const router = useRouter();
  const workspace = useWorkspace();

  const [sale, load] = useLoaded(
    useCallback(async (): Promise<Sale | "error" | null> => {
      if (workspace.state !== "ready") return null;
      const { data } = await api.GET("/v1/orgs/{orgId}/sales/{orderId}", {
        params: { path: { orgId: workspace.orgId, orderId: orderId! } },
      });
      return data ?? "error";
    }, [api, workspace, orderId]),
  );

  const title = <Stack.Screen options={{ title: t("sell.title") }} />;
  if (workspace.state !== "ready" || sale === null)
    return (
      <Screen edges={[]}>
        {title}
        <SkeletonRows count={4} />
      </Screen>
    );
  if (sale === "error")
    return (
      <Screen edges={[]}>
        {title}
        <Banner tone="danger">{t("error.generic")}</Banner>
        <Button block variant="secondary" label={t("action.retry")} onPress={load} />
      </Screen>
    );
  return (
    <SaleForm
      orgId={workspace.orgId}
      sale={sale}
      reload={load}
      onNewSale={() => router.replace("/sell")}
    />
  );
}

function SaleForm({
  orgId,
  sale,
  reload,
  onNewSale,
}: {
  orgId: string;
  sale: Sale;
  reload: () => void;
  onNewSale: () => void;
}) {
  const { api, t, language } = useApp();
  const router = useRouter();
  const money = (minor: number) => price(minor, sale.currency, language);
  const methodLabel = useMethodLabel();
  const payment = usePayment();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Schemas["CheckoutDone"] | null>(null);
  const [cancelled, setCancelled] = useState(false);
  const owe = sale.dueMinor;
  const { enough, tendered } = payment.figures(owe);
  const title = <Stack.Screen options={{ title: t("sell.title") }} />;

  if (cancelled)
    return (
      <Screen edges={[]}>
        {title}
        <Banner tone="success">{t("sell.cancelled")}</Banner>
        <Button block variant="secondary" label={t("sell.new")} onPress={onNewSale} />
      </Screen>
    );
  if (done)
    return (
      <Screen edges={[]}>
        {title}
        <DoneView done={done} onClose={onNewSale} closeLabel={t("sell.new")} />
      </Screen>
    );
  if (sale.receiptNumber)
    return (
      <Screen edges={[]}>
        {title}
        <Banner tone="success">
          {t("counter.checkout.alreadyDone", { number: sale.receiptNumber })}
        </Banner>
        <Button
          block
          label={t("receipt.open")}
          onPress={() => router.push(`/receipt/${sale.orderId}`)}
        />
        <Button block variant="secondary" label={t("sell.new")} onPress={onNewSale} />
      </Screen>
    );

  const take = async () => {
    setBusy(true);
    setError(null);
    const { data, error: problem } = await api.POST("/v1/orgs/{orgId}/sales/{orderId}/payment", {
      params: { path: { orgId, orderId: sale.orderId } },
      body: {
        ...(payment.cards.length > 0 ? { giftCards: payment.cards } : {}),
        ...(payment.useBalance ? { useBalance: true } : {}),
        ...(tendered === null ? {} : { cashTenderedMinor: tendered }),
      },
    });
    setBusy(false);
    if (data) return setDone(data);
    const code = (problem as { code?: string } | undefined)?.code;
    setError(
      code === "NOT_FOUND" && payment.cards.length > 0
        ? t("counter.checkout.error.card")
        : problemText(problem, t("counter.checkout.error")),
    );
    reload(); // what was paid before it failed shows on the bill
  };

  const cancel = async () => {
    setBusy(true);
    setError(null);
    const { response, error: problem } = await api.POST("/v1/orgs/{orgId}/sales/{orderId}/cancel", {
      params: { path: { orgId, orderId: sale.orderId } },
    });
    setBusy(false);
    if (response.ok) setCancelled(true);
    else setError(problemText(problem, t("counter.checkout.error")));
  };

  const rows: { label: string; amount: number; muted?: boolean }[] = [
    ...sale.lines.map((l) => ({ label: l.description, amount: l.totalMinor })),
    ...sale.tenders.map((x) => ({
      label: `${t("counter.checkout.paidSoFar")} · ${methodLabel(x.method)}`,
      amount: -x.amountMinor,
      muted: true,
    })),
    { label: t("counter.checkout.due"), amount: owe },
  ];

  return (
    <Screen edges={[]}>
      {title}
      <Text role="body" tone="muted">
        {t("sell.sale", { number: sale.number })}
      </Text>
      <Section title={t("counter.checkout.bill")}>
        <View>
          {rows.map((r, k) => (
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
                <Text role="body" tone={r.muted ? "muted" : "default"}>
                  {r.label}
                </Text>
                <Text role="body" tone={r.muted ? "muted" : "default"} numeric>
                  {r.amount < 0 ? `−${money(-r.amount)}` : money(r.amount)}
                </Text>
              </View>
            </View>
          ))}
          <Divider inset={0} />
        </View>
      </Section>

      <PaymentSection
        payment={payment}
        owe={owe}
        currency={sale.currency}
        balanceMinor={sale.balanceMinor}
        drawerOpen={sale.drawerOpen}
        locationId={sale.locationId}
        orgId={orgId}
        onDrawerOpened={reload}
      />

      {error ? <Banner tone="danger">{error}</Banner> : null}

      <Button
        block
        loading={busy}
        disabled={(owe > 0 && !enough) || (owe > 0 && !payment.valueUsed && !sale.drawerOpen)}
        label={
          owe > 0 && !payment.valueUsed
            ? t("counter.checkout.take", { amount: money(owe) })
            : t("counter.checkout.complete")
        }
        onPress={take}
      />
      {sale.canCancel ? (
        <Button block variant="secondary" label={t("sell.cancel")} onPress={cancel} />
      ) : null}
    </Screen>
  );
}
