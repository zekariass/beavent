import { problemMessage } from "@beavent/i18n";
import type { Schemas } from "@beavent/api-client";
import {
  Banner,
  Button,
  Chip,
  Divider,
  IconButton,
  Screen,
  ScreenScroll,
  Section,
  SkeletonRows,
  Text,
  TextField,
  useApp,
  ActionBar,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { price } from "@beavent/venue";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { View } from "react-native";

import { DoneView, useMethodLabel } from "@/components/counter/done";
import { ProblemState } from "@/components/problem-state";
import { PaymentSection, usePayment } from "@/components/counter/payment";
import { ProductPicker, sellables, type Sellable } from "@/components/counter/product-picker";
import { useLoaded } from "@/hooks/use-loaded";
import { useWorkspace } from "@/hooks/use-workspace";
import { minorOrZero } from "@/lib/money";

const PRESETS = [5, 10, 15] as const;

type Bill = Schemas["CheckoutBill"];

/**
 * Checking a visit out at the counter (plan 4.1, 4.2, 4.5): the bill, goods, a discount, a tip split between the team,
 * gift cards and credit, the cash for the rest and the change. One primary action completes the sale and issues the
 * receipt.
 */
export default function CheckoutScreen() {
  const { appointmentId } = useLocalSearchParams<{ appointmentId: string }>();
  const { api, t, language } = useApp();
  const router = useRouter();
  const workspace = useWorkspace();
  const [failed, setFailed] = useState<"error" | "offline" | null>(null);
  const [loaded, load] = useLoaded(
    useCallback(async (): Promise<{ bill: Bill; products: Sellable[] } | "error" | null> => {
      if (workspace.state !== "ready") return null;
      const orgId = workspace.orgId;
      setFailed(null);
      let data: Bill | undefined;
      try {
        data = (
          await api.GET("/v1/orgs/{orgId}/appointments/{appointmentId}/checkout", {
            params: { path: { orgId, appointmentId: appointmentId! } },
          })
        ).data;
      } catch {
        setFailed("offline");
        return "error";
      }
      if (!data) {
        setFailed("error");
        return "error";
      }
      // Goods for sale at the visit's location; staff who may not list products just get no section.
      const { data: catalogue } = await api.GET("/v1/orgs/{orgId}/products", {
        params: { path: { orgId }, query: { locationId: data.locationId } },
      });
      return {
        bill: data,
        products: sellables(catalogue?.items ?? [], language).filter(
          (i) => i.onHand === null || i.onHand > 0,
        ),
      };
    }, [api, workspace, appointmentId, language]),
  );

  if (workspace.state !== "ready" || loaded === null)
    return (
      <Screen edges={[]}>
        <Stack.Screen options={{ title: t("counter.checkout.title") }} />
        <SkeletonRows count={4} />
      </Screen>
    );
  if (loaded === "error")
    return (
      <Screen edges={[]}>
        <Stack.Screen options={{ title: t("counter.checkout.title") }} />
        <ProblemState
          title={t("counter.checkout.errorTitle")}
          body={failed === "offline" ? t("error.offline") : t("counter.checkout.errorBody")}
          retryLabel={t("action.retry")}
          onRetry={load}
        />
      </Screen>
    );
  return (
    <CheckoutForm
      orgId={workspace.orgId}
      bill={loaded.bill}
      products={loaded.products}
      reload={load}
      onClose={() => router.back()}
    />
  );
}

function CheckoutForm({
  orgId,
  bill,
  products,
  reload,
  onClose,
}: {
  orgId: string;
  bill: Bill;
  products: Sellable[];
  reload: () => void;
  onClose: () => void;
}) {
  const { api, t, language } = useApp();
  const money = (minor: number) => price(minor, bill.currency, language);
  const methodLabel = useMethodLabel();
  const payment = usePayment();
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [preset, setPreset] = useState<number | "none" | "other">("none");
  const [tips, setTips] = useState<Record<string, string>>({});
  const [discountOn, setDiscountOn] = useState(false);
  const [discountKind, setDiscountKind] = useState<"PERCENT" | "AMOUNT">("PERCENT");
  const [discountValue, setDiscountValue] = useState("");
  const [discountReason, setDiscountReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Schemas["CheckoutDone"] | null>(null);

  const goods = products.filter((p) => (quantities[p.variantId] ?? 0) > 0);
  const goodsTotal = goods.reduce(
    (sum, p) => sum + p.priceMinor * (quantities[p.variantId] ?? 0),
    0,
  );
  const discountMinor = useMemo(() => {
    if (!discountOn || !bill.canDiscount) return 0;
    const v = discountKind === "PERCENT" ? Number(discountValue) : minorOrZero(discountValue);
    if (!Number.isFinite(v) || v <= 0) return 0;
    const raw =
      discountKind === "PERCENT" ? Math.round((bill.totalMinor * Math.min(v, 100)) / 100) : v;
    return Math.min(raw, bill.totalMinor);
  }, [discountOn, discountKind, discountValue, bill.canDiscount, bill.totalMinor]);
  const tipBase = bill.totalMinor - discountMinor;
  const tipTotal = bill.team.reduce((sum, p) => sum + minorOrZero(tips[p.staffId] ?? ""), 0);
  const owe = bill.dueMinor - discountMinor + tipTotal + goodsTotal;
  const { enough, tendered } = payment.figures(owe);

  /** A tip as a share of the visit, split evenly between the team (the first person gets the odd coin). */
  const choose = (next: number | "none" | "other") => {
    setPreset(next);
    if (next === "other") return;
    const total = next === "none" ? 0 : Math.round((tipBase * next) / 100);
    const n = Math.max(bill.team.length, 1);
    const each = Math.floor(total / n);
    const rest = total - each * n;
    setTips(
      Object.fromEntries(
        bill.team.map((p, i) => [
          p.staffId,
          total === 0 ? "" : String((each + (i === 0 ? rest : 0)) / 100),
        ]),
      ),
    );
    payment.setCash(null);
  };

  const take = async () => {
    setBusy(true);
    setError(null);
    const { data, error: problem } = await api.POST(
      "/v1/orgs/{orgId}/appointments/{appointmentId}/checkout",
      {
        params: { path: { orgId, appointmentId: bill.appointmentId } },
        body: {
          tips: bill.team
            .map((p) => ({ staffId: p.staffId, amountMinor: minorOrZero(tips[p.staffId] ?? "") }))
            .filter((x) => x.amountMinor > 0),
          ...(goods.length > 0
            ? {
                products: goods.map((p) => ({
                  variantId: p.variantId,
                  quantity: quantities[p.variantId] ?? 0,
                })),
              }
            : {}),
          ...(discountMinor > 0
            ? {
                discount: {
                  kind: discountKind,
                  value:
                    discountKind === "PERCENT" ? Number(discountValue) : minorOrZero(discountValue),
                  reason: discountReason.trim(),
                },
              }
            : {}),
          ...(payment.cards.length > 0 ? { giftCards: payment.cards } : {}),
          ...(payment.useBalance ? { useBalance: true } : {}),
          ...(tendered === null ? {} : { cashTenderedMinor: tendered }),
        },
      },
    );
    setBusy(false);
    if (data) return setDone(data);
    const code = (problem as { code?: string } | undefined)?.code;
    setError(
      code === "NOT_FOUND" && payment.cards.length > 0
        ? t("counter.checkout.error.card")
        : problemMessage(problem, t, { language, fallback: t("counter.checkout.error") }),
    );
    reload(); // what was paid before it failed shows on the bill
  };

  if (done)
    return (
      <Screen edges={[]} scroll={false}>
        <Stack.Screen
          options={{
            title: "",
            headerBackVisible: false,
            headerRight: () => (
              <IconButton icon="close" label={t("booking.close")} onPress={onClose} />
            ),
          }}
        />
        <DoneView done={done} onClose={onClose} closeLabel={t("counter.checkout.back")} />
      </Screen>
    );
  if (bill.receiptNumber)
    return (
      <Screen edges={[]}>
        <Stack.Screen options={{ title: t("counter.checkout.title") }} />
        <Banner tone="success">
          {t("counter.checkout.alreadyDone", { number: bill.receiptNumber })}
        </Banner>
        <ReceiptLink orderId={bill.orderId ?? null} />
      </Screen>
    );
  if (!bill.canCheckout)
    return (
      <Screen edges={[]}>
        <Stack.Screen options={{ title: t("counter.checkout.title") }} />
        <Banner tone="info">{t("counter.checkout.cannot", { status: bill.status })}</Banner>
      </Screen>
    );

  return (
    <Screen edges={[]} scroll={false}>
      <Stack.Screen options={{ title: t("counter.checkout.title") }} />
      <ScreenScroll top>
        <Text role="bodyMedium" tone="muted" numeric>
          {[bill.reference, bill.customerName].filter(Boolean).join(" · ")}
        </Text>

        <Section title={t("counter.checkout.bill")}>
          <View>
            {bill.lines.map((l, i) => (
              <BillRow money={money} key={i} label={l.description} amount={l.totalMinor} />
            ))}
            {goods.map((p) => (
              <BillRow
                money={money}
                key={p.variantId}
                label={t("counter.checkout.products.row", {
                  name: p.name,
                  count: String(quantities[p.variantId] ?? 0),
                })}
                amount={p.priceMinor * (quantities[p.variantId] ?? 0)}
              />
            ))}
            {discountMinor > 0 ? (
              <BillRow
                money={money}
                label={t("counter.checkout.discount.row")}
                amount={-discountMinor}
              />
            ) : null}
            {bill.paidMinor > 0 ? (
              <BillRow
                money={money}
                label={t("counter.checkout.paidOnline")}
                amount={-bill.paidMinor}
                muted
              />
            ) : null}
            {bill.tenders.map((x, i) => (
              <BillRow
                money={money}
                key={`t${i}`}
                label={`${t("counter.checkout.paidSoFar")} · ${methodLabel(x.method)}`}
                amount={-x.amountMinor}
                muted
              />
            ))}
            <BillRow
              money={money}
              label={tipTotal > 0 ? t("counter.checkout.subtotal") : t("counter.checkout.due")}
              amount={bill.dueMinor - discountMinor + goodsTotal}
              strong={tipTotal === 0}
            />
            {tipTotal > 0 ? (
              <>
                <BillRow money={money} label={t("counter.checkout.tip")} amount={tipTotal} />
                <BillRow
                  money={money}
                  label={t("counter.checkout.totalToPay")}
                  amount={owe}
                  strong
                />
              </>
            ) : null}
            <Divider inset={0} />
          </View>
        </Section>

        {products.length > 0 ? (
          <Section title={t("counter.checkout.products")}>
            <ProductPicker
              items={products}
              quantities={quantities}
              onChange={(id, q) => {
                setQuantities({ ...quantities, [id]: Math.max(q, 0) });
                payment.setCash(null);
              }}
            />
          </Section>
        ) : null}

        {bill.canDiscount ? (
          <Section title={t("counter.checkout.discount")}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[2] }}>
              <Chip
                selected={!discountOn}
                label={t("counter.checkout.discount.none")}
                onPress={() => {
                  setDiscountOn(false);
                  payment.setCash(null);
                }}
              />
              <Chip
                selected={discountOn}
                label={t("counter.checkout.discount")}
                onPress={() => {
                  setDiscountOn(true);
                  payment.setCash(null);
                }}
              />
            </View>
            {discountOn ? (
              <>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[2] }}>
                  {(["PERCENT", "AMOUNT"] as const).map((k) => (
                    <Chip
                      key={k}
                      selected={discountKind === k}
                      label={t(`counter.checkout.discount.${k}`)}
                      onPress={() => setDiscountKind(k)}
                    />
                  ))}
                </View>
                <TextField
                  label={t("counter.checkout.discount.value")}
                  keyboardType="decimal-pad"
                  value={discountValue}
                  onChangeText={(v) => {
                    setDiscountValue(v);
                    payment.setCash(null);
                  }}
                />
                <TextField
                  label={t("counter.checkout.discount.reason")}
                  value={discountReason}
                  onChangeText={setDiscountReason}
                  maxLength={200}
                />
              </>
            ) : null}
          </Section>
        ) : null}

        {bill.team.length > 0 ? (
          <Section title={t("counter.checkout.tip")}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[2] }}>
              {(["none", ...PRESETS, "other"] as const).map((p) => (
                <Chip
                  key={p}
                  selected={preset === p}
                  label={
                    p === "none"
                      ? t("counter.checkout.tip.none")
                      : p === "other"
                        ? t("counter.checkout.tip.other")
                        : `${p}%`
                  }
                  onPress={() => choose(p)}
                />
              ))}
            </View>
            {preset !== "none"
              ? bill.team.map((p) => (
                  <TextField
                    key={p.staffId}
                    label={t("counter.checkout.tip.for", { name: p.name })}
                    keyboardType="decimal-pad"
                    value={tips[p.staffId] ?? ""}
                    onChangeText={(v) => {
                      setTips({ ...tips, [p.staffId]: v });
                      setPreset("other");
                      payment.setCash(null);
                    }}
                  />
                ))
              : null}
          </Section>
        ) : null}

        <PaymentSection
          payment={payment}
          owe={owe}
          currency={bill.currency}
          balanceMinor={bill.balanceMinor}
          drawerOpen={bill.drawerOpen}
          locationId={bill.locationId}
          orgId={orgId}
          onDrawerOpened={reload}
        />

        {error ? <Banner tone="danger">{error}</Banner> : null}
      </ScreenScroll>
      <ActionBar
        primary={{
          loading: busy,
          disabled:
            (owe > 0 && !enough) ||
            (owe > 0 && !payment.valueUsed && !bill.drawerOpen) ||
            (discountOn && discountMinor > 0 && discountReason.trim().length < 3),
          label:
            owe > 0 && !payment.valueUsed
              ? t("counter.checkout.take", { amount: money(owe) })
              : t("counter.checkout.complete"),
          onPress: take,
        }}
      />
    </Screen>
  );
}

function BillRow({
  label,
  amount,
  muted,
  strong,
  money,
}: {
  label: string;
  amount: number;
  muted?: boolean;
  strong?: boolean;
  money: (minor: number) => string;
}) {
  return (
    <View>
      <Divider inset={0} />
      <View
        style={{
          flexDirection: "row",
          justifyContent: "space-between",
          gap: space[4],
          paddingVertical: space[3],
        }}
      >
        <Text role={strong ? "bodyStrong" : "body"} tone={muted ? "muted" : "default"}>
          {label}
        </Text>
        <Text role={strong ? "bodyStrong" : "body"} tone={muted ? "muted" : "default"} numeric>
          {amount < 0 ? `−${money(-amount)}` : money(amount)}
        </Text>
      </View>
    </View>
  );
}

function ReceiptLink({ orderId }: { orderId: string | null }) {
  const { t } = useApp();
  const router = useRouter();
  if (!orderId) return null;
  return (
    <Button block label={t("receipt.open")} onPress={() => router.push(`/receipt/${orderId}`)} />
  );
}
