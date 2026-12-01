import { Group, ListRow, Screen, ScreenTitle, SignInPanel, useApp } from "@beavent/native";
import { price } from "@beavent/venue";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";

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

  useFocusEffect(
    useCallback(() => {
      if (workspace.state !== "ready") return;
      let cancelled = false;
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
      {signedIn === false ? <SignInPanel /> : null}
      {signedIn ? (
        <Group>
          <ListRow title={t("portal.nav.sell")} chevron onPress={() => router.push("/sell")} />
          <ListRow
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
        </Group>
      ) : null}
    </Screen>
  );
}
