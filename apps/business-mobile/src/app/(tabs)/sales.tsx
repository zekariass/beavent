import { Screen, ScreenTitle, SignInPanel, useApp, IconCircle, Row, Rows } from "@beavent/native";
import { price } from "@beavent/venue";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";

import { PlaceChips } from "@/components/place-chips";
import { useWorkspace } from "@/hooks/use-workspace";

/** Sales (DD13): selling goods at the counter and the cash drawer; visits are checked out from their own screen. */
export default function SalesScreen() {
  const { api, t, language, signedIn } = useApp();
  const router = useRouter();
  const workspace = useWorkspace();
  const [drawer, setDrawer] = useState<{
    open: boolean;
    expected: number;
    currency: string;
  } | null>(null);

  // How many refund requests wait for an answer (only those who may answer them are told).
  const [waiting, setWaiting] = useState<{ count: number } | null>(null);

  useFocusEffect(
    useCallback(() => {
      if (workspace.state !== "ready") return;
      let cancelled = false;
      api
        .GET("/v1/orgs/{orgId}/refund-requests/waiting", {
          params: { path: { orgId: workspace.orgId } },
        })
        .then(({ data }) => !cancelled && setWaiting(data ?? null))
        .catch(() => undefined);
      api
        .GET("/v1/orgs/{orgId}/cash-drawer", {
          params: {
            path: { orgId: workspace.orgId },
            query: { locationId: workspace.location.id },
          },
        })
        .then(({ data }) => {
          if (cancelled || !data) return;
          setDrawer({
            open: !!data.session,
            expected: data.session?.expectedMinor ?? 0,
            currency: data.session?.currency ?? "ETB",
          });
        })
        .catch(() => undefined);
      return () => {
        cancelled = true;
      };
    }, [api, workspace]),
  );

  return (
    <Screen inTabs>
      <ScreenTitle>{t("nav.sales")}</ScreenTitle>
      <PlaceChips workspace={workspace} />
      {signedIn === false ? <SignInPanel /> : null}
      {signedIn ? (
        <Rows>
          <Row
            leading={<IconCircle icon="tag" />}
            title={t("portal.nav.sell")}
            subtitle={t("mobile.sales.sellHint")}
            chevron
            onPress={() => router.push("/sell")}
          />
          <Row
            leading={<IconCircle icon="wallet" />}
            title={t("cash.title")}
            subtitle={
              drawer === null
                ? undefined
                : drawer.open
                  ? t("mobile.sales.drawerOpen", {
                      amount: price(drawer.expected, drawer.currency, language),
                    })
                  : t("cash.closed")
            }
            chevron
            onPress={() => router.push("/cash")}
          />
          {waiting ? (
            <Row
              leading={<IconCircle icon="refresh" tone="neutral" />}
              title={t("refundRequests.title")}
              trailing={waiting.count > 0 ? String(waiting.count) : undefined}
              trailingTone="primary"
              chevron
              onPress={() => router.push("/refund-requests")}
            />
          ) : null}
        </Rows>
      ) : null}
    </Screen>
  );
}
