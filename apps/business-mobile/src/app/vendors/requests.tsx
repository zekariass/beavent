import { problemMessage } from "@beavent/i18n";
import type { Schemas } from "@beavent/api-client";
import { Banner, Button, Chip, Divider, EmptyState, Screen, Text, useApp } from "@beavent/native";
import { space } from "@beavent/ui";
import { Stack } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";

import { useNow } from "@/door/use-now";
import { LeadRow } from "@/components/vendors/lead-row";
import { allowed, Blocked, RemoteGate } from "@/components/vendors/states";
import { useRemote, useVendorWorkspace } from "@/hooks/use-vendor";
import { LEAD_TABS, leadTabCount, type LeadTab } from "@/logic/vendors";

type LeadPage = Schemas["LeadPage"];

/**
 * Quote requests (Figma V-08): the inbox, in four tabs (New, Quoted, Won, Lost; declined requests are under Lost) with
 * the count in each. A row opens the request. The caption under the list is the design's.
 */
export default function RequestsScreen() {
  const { t, api } = useApp();
  const workspace = useVendorWorkspace();
  const [tab, setTab] = useState<LeadTab>("NEW");
  const orgId = workspace.state === "ready" ? workspace.orgId : null;
  // The counts of every tab come with any page; a one-item page of the New tab keeps them fresh whichever tab is open.
  const [counts] = useRemote<LeadPage>(
    useCallback(async () => {
      if (!orgId) return null;
      return api.GET("/v1/orgs/{orgId}/quote-requests", {
        params: { path: { orgId }, query: { state: "NEW", limit: 1 } },
      });
    }, [api, orgId]),
  );
  if (!allowed(workspace, "quotes"))
    return (
      <Blocked workspace={workspace} need="quotes" title={t("vendorConsole.requests.title")} />
    );
  return (
    <Screen edges={[]}>
      <Stack.Screen options={{ title: t("vendorConsole.requests.title") }} />
      <View
        accessibilityRole="tablist"
        style={{ flexDirection: "row", flexWrap: "wrap", gap: space[2] }}
      >
        {LEAD_TABS.map((value) => {
          const count = counts.state === "ready" ? leadTabCount(counts.data.counts, value) : null;
          const label = t(`vendorConsole.requests.tab.${value}`);
          return (
            <Chip
              key={value}
              label={value === "NEW" && count ? `${label} (${count})` : label}
              selected={tab === value}
              onPress={() => setTab(value)}
            />
          );
        })}
      </View>
      <Inbox key={tab} orgId={workspace.orgId} tab={tab} />
    </Screen>
  );
}

function Inbox({ orgId, tab }: { orgId: string; tab: LeadTab }) {
  const { t, api, language } = useApp();
  const [remote, reload] = useRemote<LeadPage>(
    useCallback(
      () =>
        api.GET("/v1/orgs/{orgId}/quote-requests", {
          params: { path: { orgId }, query: { state: tab, limit: 30 } },
        }),
      [api, orgId, tab],
    ),
  );
  const [more, setMore] = useState<{
    base: LeadPage;
    items: Schemas["Lead"][];
    cursor: string | null;
  } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const now = useNow(60_000);
  return (
    <RemoteGate remote={remote} reload={reload}>
      {(page) => {
        const extra = more && more.base === page ? more : null;
        const items = [...page.items, ...(extra?.items ?? [])];
        const cursor = extra ? extra.cursor : (page.page.nextCursor ?? null);
        if (items.length === 0)
          return (
            <EmptyState
              icon="list"
              title={t(`vendorConsole.requests.empty.${tab}`)}
              body={t(
                tab === "NEW"
                  ? "vendorConsole.requests.emptyNewBody"
                  : `vendorConsole.requests.emptyBody.${tab}`,
              )}
            />
          );
        return (
          <>
            <View>
              {items.map((lead, k) => (
                <View key={lead.id}>
                  {k > 0 && <Divider inset={0} />}
                  <LeadRow lead={lead} now={now} />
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
                      "/v1/orgs/{orgId}/quote-requests",
                      {
                        params: { path: { orgId }, query: { state: tab, limit: 30, cursor } },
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
            <Text role="caption" tone="muted">
              {t("vendorConsole.requests.caption")}
            </Text>
          </>
        );
      }}
    </RemoteGate>
  );
}
