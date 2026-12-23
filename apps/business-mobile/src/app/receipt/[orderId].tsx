import type { Schemas } from "@beavent/api-client";
import type { MessageKey } from "@beavent/i18n";
import { Banner, Button, Screen, ScreenScroll, SkeletonRows, useApp } from "@beavent/native";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useState } from "react";

import { ActionBar } from "@/components/action-bar";
import { ReceiptBody } from "@/components/receipt-body";
import { useLoaded } from "@/hooks/use-loaded";
import { useWorkspace } from "@/hooks/use-workspace";

type Receipt = Schemas["ReceiptView"];

/** A sale's receipt for the front desk (plan 4.3): shown, and sent to the customer by text message or email. */
export default function ReceiptScreen() {
  const { orderId } = useLocalSearchParams<{ orderId: string }>();
  const { api, t } = useApp();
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

  return (
    <Screen edges={[]} scroll={false}>
      {title}
      <ScreenScroll top>
        <ReceiptBody receipt={receipt} />
        {via ? <Banner tone="success">{t(`receipt.sent.${via}` as MessageKey)}</Banner> : null}
        {error ? <Banner tone="danger">{error}</Banner> : null}
      </ScreenScroll>
      <ActionBar
        secondary={{
          label: t("refund.title"),
          onPress: () => router.push(`/refund/${orderId}`),
        }}
        primary={{ label: t("receipt.send"), loading: busy, onPress: () => void send() }}
      />
    </Screen>
  );
}
