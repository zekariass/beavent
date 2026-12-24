import type { Schemas } from "@beavent/api-client";
import { Banner, Button, Screen, SkeletonRows, useApp } from "@beavent/native";
import { Stack } from "expo-router";
import { useCallback } from "react";

import { PlaceChips } from "@/components/place-chips";
import { DrawerView, type DrawerActions } from "@/components/drawer";
import { useRange } from "@/components/visit";
import { useLoaded } from "@/hooks/use-loaded";
import { useWorkspace } from "@/hooks/use-workspace";

type State = Schemas["CashDrawerState"];

/** The cash drawer of the location (plan 4.1): open with a float, cash sales and movements, count and close. */
export default function CashScreen() {
  const { api, t } = useApp();
  const workspace = useWorkspace();
  const zone = workspace.state === "ready" ? workspace.location.timezone : "Africa/Addis_Ababa";
  const range = useRange(zone);
  const time = (iso: string) => range(iso).primary;
  const dualTime = (iso: string) =>
    [range(iso).primary, range(iso).secondary].filter(Boolean).join(" · ");

  const [state, load] = useLoaded(
    useCallback(async (): Promise<State | "error" | null> => {
      if (workspace.state !== "ready") return null;
      const { data } = await api.GET("/v1/orgs/{orgId}/cash-drawer", {
        params: { path: { orgId: workspace.orgId }, query: { locationId: workspace.location.id } },
      });
      return data ?? "error";
    }, [api, workspace]),
  );

  const title = <Stack.Screen options={{ title: t("cash.title") }} />;
  if (workspace.state !== "ready" || state === null)
    return (
      <Screen edges={[]}>
        {title}
        <PlaceChips workspace={workspace} />
        <SkeletonRows count={4} />
      </Screen>
    );
  if (state === "error")
    return (
      <Screen edges={[]}>
        {title}
        <Banner tone="danger">{t("error.generic")}</Banner>
        <Button block variant="secondary" label={t("action.retry")} onPress={load} />
      </Screen>
    );

  const orgId = workspace.orgId;
  const sessionId = state.session?.id ?? "";
  const done = (r: { response: Response; data?: unknown; error?: unknown }) => ({
    ok: !!r.data,
    status: r.response.status,
    problem: r.error,
  });
  const actions: DrawerActions = {
    open: async (openingFloatMinor) =>
      done(
        await api.POST("/v1/orgs/{orgId}/cash-drawer/open", {
          params: { path: { orgId } },
          body: { locationId: workspace.location.id, openingFloatMinor },
        }),
      ),
    move: async (kind, amountMinor, note) =>
      done(
        await api.POST("/v1/orgs/{orgId}/cash-drawer/{sessionId}/movements", {
          params: { path: { orgId, sessionId } },
          body: { kind, amountMinor, note },
        }),
      ),
    close: async (countedMinor) =>
      done(
        await api.POST("/v1/orgs/{orgId}/cash-drawer/{sessionId}/close", {
          params: { path: { orgId, sessionId } },
          body: { countedMinor },
        }),
      ),
  };

  return (
    <Screen edges={[]}>
      {title}
      <PlaceChips workspace={workspace} />
      <DrawerView
        session={state.session ?? null}
        history={state.history}
        actions={actions}
        time={time}
        dualTime={dualTime}
        onChanged={load}
      />
    </Screen>
  );
}
