import type { Schemas } from "@beavent/api-client";
import {
  Banner,
  Button,
  Divider,
  EmptyState,
  Screen,
  SkeletonRows,
  Text,
  useApp,
} from "@beavent/native";
import { Stack } from "expo-router";
import { useCallback } from "react";
import { View } from "react-native";

import { RequestRow } from "@/components/refund/request-row";
import { useLoaded } from "@/hooks/use-loaded";
import { useWorkspace } from "@/hooks/use-workspace";

/** The refund requests customers made that wait for an answer (plan 5.2), oldest first. */
export default function RefundRequestsScreen() {
  const { api, t } = useApp();
  const workspace = useWorkspace();
  const [items, reload] = useLoaded(
    useCallback(async (): Promise<Schemas["RefundRequestItem"][] | "error" | null> => {
      if (workspace.state !== "ready") return null;
      const { data } = await api.GET("/v1/orgs/{orgId}/refund-requests", {
        params: { path: { orgId: workspace.orgId } },
      });
      return data?.items ?? "error";
    }, [api, workspace]),
  );

  const title = <Stack.Screen options={{ title: t("refundRequests.title") }} />;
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
        <Button block variant="secondary" label={t("action.retry")} onPress={reload} />
      </Screen>
    );
  return (
    <Screen edges={[]}>
      {title}
      {items.length === 0 ? (
        <EmptyState icon="refresh" title={t("refundRequests.empty")} />
      ) : (
        <>
          <Text role="body" tone="muted">
            {t("refundRequests.intro")}
          </Text>
          <View>
            {items.map((item, k) => (
              <View key={item.id}>
                {k > 0 && <Divider inset={0} />}
                <RequestRow orgId={workspace.orgId} item={item} onAnswered={reload} />
              </View>
            ))}
            <Divider inset={0} />
          </View>
        </>
      )}
    </Screen>
  );
}
