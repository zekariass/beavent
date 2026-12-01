import { Banner, Button, EmptyState, Screen, SkeletonRows, Text, useApp } from "@beavent/native";
import { space } from "@beavent/ui";
import { price } from "@beavent/venue";
import { Stack, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";

import { ProductPicker, sellables, type Sellable } from "@/components/counter/product-picker";
import { useLoaded } from "@/hooks/use-loaded";
import { useWorkspace } from "@/hooks/use-workspace";
import { problemText } from "@/lib/money";

/** Selling goods at the counter with no visit (plan 4.5): choose what is sold, then go on to take the payment. */
export default function SellScreen() {
  const { api, t, language } = useApp();
  const router = useRouter();
  const workspace = useWorkspace();
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [items, load] = useLoaded(
    useCallback(async (): Promise<Sellable[] | "error" | null> => {
      if (workspace.state !== "ready") return null;
      const { data } = await api.GET("/v1/orgs/{orgId}/products", {
        params: { path: { orgId: workspace.orgId }, query: { locationId: workspace.location.id } },
      });
      return data
        ? sellables(data.items, language).filter((i) => i.onHand === null || i.onHand > 0)
        : "error";
    }, [api, workspace, language]),
  );

  const title = <Stack.Screen options={{ title: t("sell.title") }} />;
  if (workspace.state !== "ready" || items === null)
    return (
      <Screen edges={[]}>
        {title}
        <SkeletonRows count={4} />
      </Screen>
    );
  if (items === "error")
    return (
      <Screen edges={[]}>
        {title}
        <Banner tone="danger">{t("error.generic")}</Banner>
        <Button block variant="secondary" label={t("action.retry")} onPress={load} />
      </Screen>
    );
  if (items.length === 0)
    return (
      <Screen edges={[]}>
        {title}
        <EmptyState title={t("sell.none")} />
      </Screen>
    );

  const chosen = items.filter((i) => (quantities[i.variantId] ?? 0) > 0);
  const currency = items[0]!.currency;
  const total = chosen.reduce((sum, i) => sum + i.priceMinor * (quantities[i.variantId] ?? 0), 0);

  const start = async () => {
    setBusy(true);
    setError(null);
    const { data, error: problem } = await api.POST("/v1/orgs/{orgId}/sales", {
      params: { path: { orgId: workspace.orgId } },
      body: {
        locationId: workspace.location.id,
        items: chosen.map((i) => ({
          variantId: i.variantId,
          quantity: quantities[i.variantId] ?? 0,
        })),
      },
    });
    setBusy(false);
    if (data) return router.replace(`/sell/${data.orderId}`);
    const code = (problem as { code?: string } | undefined)?.code;
    setError(
      code === "CONFLICT" ? t("sell.error.stock") : problemText(problem, t("error.generic")),
    );
    load();
  };

  return (
    <Screen edges={[]}>
      {title}
      <Text role="body" tone="muted">
        {t("sell.intro")}
      </Text>
      <ProductPicker
        items={items}
        quantities={quantities}
        onChange={(id, q) => setQuantities({ ...quantities, [id]: Math.max(q, 0) })}
      />
      <View style={{ flexDirection: "row", justifyContent: "space-between", gap: space[4] }}>
        <Text role="title2">{t("sell.total")}</Text>
        <Text role="title2" numeric>
          {price(total, currency, language)}
        </Text>
      </View>
      {error ? <Banner tone="danger">{error}</Banner> : null}
      <Button
        block
        loading={busy}
        disabled={chosen.length === 0}
        label={t("sell.start")}
        onPress={start}
      />
    </Screen>
  );
}
