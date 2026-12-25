import { problemMessage } from "@beavent/i18n";
import type { Schemas } from "@beavent/api-client";
import { Banner, Button, Chip, Divider, EmptyState, Screen, useApp } from "@beavent/native";
import { space } from "@beavent/ui";
import { Stack } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";

import { BookingRow } from "@/components/vendors/booking-row";
import { allowed, Blocked, RemoteGate } from "@/components/vendors/states";
import { useRemote, useVendorWorkspace } from "@/hooks/use-vendor";

type Page = Schemas["VendorBookingPage"];
type When = "upcoming" | "past";

/** The vendor's bookings: upcoming (held and confirmed) and past (completed, cancelled, expired), soonest event first. */
export default function BookingsScreen() {
  const { t } = useApp();
  const workspace = useVendorWorkspace();
  const [when, setWhen] = useState<When>("upcoming");
  const title = t("vendorConsole.bookings.title");
  if (!allowed(workspace, "quotes"))
    return <Blocked workspace={workspace} need="quotes" title={title} />;
  return (
    <Screen edges={[]}>
      <Stack.Screen options={{ title }} />
      <View
        accessibilityRole="tablist"
        style={{ flexDirection: "row", gap: space[2], flexWrap: "wrap" }}
      >
        {(["upcoming", "past"] as const).map((value) => (
          <Chip
            key={value}
            label={t(`vendorConsole.bookings.${value}`)}
            selected={when === value}
            onPress={() => setWhen(value)}
          />
        ))}
      </View>
      <List key={when} orgId={workspace.orgId} when={when} />
    </Screen>
  );
}

function List({ orgId, when }: { orgId: string; when: When }) {
  const { t, api, language } = useApp();
  const [remote, reload] = useRemote<Page>(
    useCallback(
      () =>
        api.GET("/v1/orgs/{orgId}/vendor-bookings", {
          params: { path: { orgId }, query: { when, limit: 30 } },
        }),
      [api, orgId, when],
    ),
  );
  const [more, setMore] = useState<{
    base: Page;
    items: Schemas["VendorBooking"][];
    cursor: string | null;
  } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <RemoteGate remote={remote} reload={reload}>
      {(page) => {
        const extra = more && more.base === page ? more : null;
        const items = [...page.items, ...(extra?.items ?? [])];
        const cursor = extra ? extra.cursor : (page.page.nextCursor ?? null);
        if (items.length === 0)
          return (
            <EmptyState
              icon="calendarDays"
              title={t(`vendorConsole.bookings.empty.${when}`)}
              body={when === "upcoming" ? t("vendorConsole.bookings.emptyBody") : undefined}
            />
          );
        return (
          <>
            <View>
              {items.map((booking, k) => (
                <View key={booking.id}>
                  {k > 0 && <Divider inset={0} />}
                  <BookingRow booking={booking} />
                </View>
              ))}
              <Divider inset={0} />
            </View>
            {error ? <Banner tone="danger">{error}</Banner> : null}
            {cursor ? (
              <Button
                block
                variant="secondary"
                loading={loadingMore}
                label={t("vendorConsole.showMore")}
                onPress={async () => {
                  setLoadingMore(true);
                  setError(null);
                  try {
                    const { data, error: problem } = await api.GET(
                      "/v1/orgs/{orgId}/vendor-bookings",
                      {
                        params: { path: { orgId }, query: { when, limit: 30, cursor } },
                      },
                    );
                    if (data)
                      setMore({
                        base: page,
                        items: [...(extra?.items ?? []), ...data.items],
                        cursor: data.page.nextCursor ?? null,
                      });
                    else
                      setError(
                        problemMessage(problem, t, { language, fallback: t("error.generic") }),
                      );
                  } catch {
                    setError(t("error.offline"));
                  }
                  setLoadingMore(false);
                }}
              />
            ) : null}
          </>
        );
      }}
    </RemoteGate>
  );
}
