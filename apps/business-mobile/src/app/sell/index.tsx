import { problemMessage } from "@beavent/i18n";
import {
  Banner,
  Button,
  EmptyState,
  Screen,
  ScreenScroll,
  SkeletonRows,
  Text,
  useApp,
  ActionBar,
} from "@beavent/native";
import { price } from "@beavent/venue";
import { Stack, useRouter } from "expo-router";
import { useCallback, useState } from "react";

import { ProductPicker, sellables, type Sellable } from "@/components/counter/product-picker";
import { PlaceChips } from "@/components/place-chips";
import { useLoaded } from "@/hooks/use-loaded";
import { useWorkspace } from "@/hooks/use-workspace";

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
        <PlaceChips workspace={workspace} />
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
        <PlaceChips workspace={workspace} />
        <EmptyState icon="tag" title={t("sell.none")} />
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
      code === "CONFLICT"
        ? t("sell.error.stock")
        : problemMessage(problem, t, { language, fallback: t("error.generic") }),
    );
    load();
  };

  return (
    <Screen edges={[]} scroll={false}>
      {title}
      <ScreenScroll top>
        <PlaceChips workspace={workspace} />
        <Text role="body" tone="muted">
          {t("sell.intro")}
        </Text>
        <ProductPicker
          items={items}
          quantities={quantities}
          onChange={(id, q) => setQuantities({ ...quantities, [id]: Math.max(q, 0) })}
        />
        {error ? <Banner tone="danger">{error}</Banner> : null}
      </ScreenScroll>
      <ActionBar
        primary={{
          loading: busy,
          disabled: chosen.length === 0,
          label:
            total > 0
              ? `${t("sell.start")} · ${price(total, currency, language)}`
              : t("sell.start"),
          onPress: start,
        }}
      />
    </Screen>
  );
}
