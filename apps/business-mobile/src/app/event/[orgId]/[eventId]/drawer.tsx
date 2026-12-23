import type { Schemas } from "@beavent/api-client";
import { Banner, Button, Screen, SkeletonRows, useApp } from "@beavent/native";
import { Stack, useLocalSearchParams } from "expo-router";
import { useCallback } from "react";

import { DrawerView, type DrawerActions } from "@/components/drawer";
import { useLoaded } from "@/hooks/use-loaded";
import { DEFAULT_ZONE, whenOf } from "@/lib/when";
import { useEvent } from "@/access/use-event";

type State = Schemas["BoxOfficeDrawerState"];

/**
 * The cash drawer of one event date (plan 7.5): one drawer for the date that the box office staff share; open it with a
 * float, see what should be in it, put money in or take it out, count it and close it. Closing records the counted amount
 * and the difference.
 */
export default function EventDrawerScreen() {
  const { orgId, eventId, d } = useLocalSearchParams<{
    orgId: string;
    eventId: string;
    d?: string;
  }>();
  const { api, t, display } = useApp();
  const event = useEvent(orgId, eventId);
  const zone =
    event.state.state === "ready"
      ? (event.state.info.dates.find((x) => x.id === d)?.timezone ?? DEFAULT_ZONE)
      : DEFAULT_ZONE;

  const [state, load] = useLoaded(
    useCallback(async (): Promise<State | "error" | "forbidden" | null> => {
      try {
        const { data, response } = await api.GET(
          "/v1/orgs/{orgId}/events/{eventId}/box-office/drawer",
          { params: { path: { orgId, eventId }, query: d ? { occurrenceId: d } : {} } },
        );
        return data ?? (response.status === 403 ? "forbidden" : "error");
      } catch {
        return "error";
      }
    }, [api, orgId, eventId, d]),
  );

  const title = <Stack.Screen options={{ title: t("door.drawer.title") }} />;
  if (state === null)
    return (
      <Screen edges={[]}>
        {title}
        <SkeletonRows count={4} />
      </Screen>
    );
  if (state === "forbidden")
    return (
      <Screen edges={[]}>
        {title}
        <Banner tone="warning">{t("door.drawer.forbidden")}</Banner>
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

  // The drawer answer names the zone of the date's place; the event's own zone is only the fallback (display only).
  const time = (iso: string) => whenOf(iso, display, state.timezone ?? zone).time.primary;
  const dualTime = (iso: string) => {
    const at = whenOf(iso, display, state.timezone ?? zone).time;
    return [at.primary, at.secondary].filter(Boolean).join(" · ");
  };
  const sessionId = state.current?.id ?? "";
  const done = (r: { response: Response; data?: unknown; error?: unknown }) => ({
    ok: !!r.data,
    status: r.response.status,
    problem: r.error,
  });
  const base = { params: { path: { orgId, eventId, sessionId } } };
  const actions: DrawerActions = {
    open: async (openingFloatMinor) => {
      // The drawer belongs to a date: without one there is nothing to open (the event screen always passes it).
      if (!d) return { ok: false, status: 400 };
      return done(
        await api.POST("/v1/orgs/{orgId}/events/{eventId}/box-office/drawer/open", {
          params: { path: { orgId, eventId } },
          body: { occurrenceId: d, openingFloatMinor },
        }),
      );
    },
    move: async (kind, amountMinor, note) =>
      done(
        await api.POST(
          "/v1/orgs/{orgId}/events/{eventId}/box-office/drawer/{sessionId}/movements",
          { ...base, body: { kind, amountMinor, note } },
        ),
      ),
    close: async (countedMinor) =>
      done(
        await api.POST("/v1/orgs/{orgId}/events/{eventId}/box-office/drawer/{sessionId}/close", {
          ...base,
          body: { countedMinor },
        }),
      ),
  };

  return (
    <Screen edges={[]}>
      {title}
      <DrawerView
        session={state.current ?? null}
        history={state.history}
        actions={actions}
        time={time}
        dualTime={dualTime}
        onChanged={load}
      />
    </Screen>
  );
}
