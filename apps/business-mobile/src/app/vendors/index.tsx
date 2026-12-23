import type { Schemas } from "@beavent/api-client";
import { Row, Rows, Screen, Skeleton, Text, useApp } from "@beavent/native";
import { Stack, useRouter } from "expo-router";
import { useCallback } from "react";

import { allowed, Blocked } from "@/components/vendors/states";
import { useRemote, useVendorWorkspace } from "@/hooks/use-vendor";
import { vendorSections, type VendorSection } from "@/logic/vendors";

const ROUTES: Record<VendorSection, string> = {
  requests: "/vendors/requests",
  bookings: "/vendors/bookings",
  availability: "/vendors/availability",
  profile: "/vendors/profile",
};

/**
 * Event services (docs/11-event-vendors.md): the entry in More for a business with the VENDOR capability. One row per
 * thing the member's rights allow: the quote requests (with how many are new), the bookings, the availability calendar,
 * and the profile with its packages. It is a More entry, not a tab: DD13 fixes the business tabs (Today, Calendar,
 * Check-in, Sales, More) and a vendor-only business has just Today and More.
 */
export default function VendorsHub() {
  const { t, api } = useApp();
  const router = useRouter();
  const workspace = useVendorWorkspace();
  const orgId = workspace.state === "ready" ? workspace.orgId : null;
  const quotes = workspace.state === "ready" && workspace.rights.quotes;
  const [waiting] = useRemote<Schemas["LeadPage"]>(
    useCallback(async () => {
      if (!orgId || !quotes) return null;
      return api.GET("/v1/orgs/{orgId}/quote-requests", {
        params: { path: { orgId }, query: { state: "NEW", limit: 1 } },
      });
    }, [api, orgId, quotes]),
  );
  if (!allowed(workspace, null))
    return <Blocked workspace={workspace} need={null} title={t("vendorConsole.title")} />;
  const newCount = waiting.state === "ready" ? waiting.data.counts.new : null;
  return (
    <Screen edges={[]}>
      <Stack.Screen options={{ title: t("vendorConsole.title") }} />
      <Text role="body" tone="muted">
        {workspace.orgName}
      </Text>
      <Rows>
        {vendorSections(workspace.rights).map((section) => (
          <Row
            key={section}
            title={t(`vendorConsole.hub.${section}`)}
            subtitle={t(`vendorConsole.hub.${section}Hint`)}
            trailing={
              section === "requests" ? (
                waiting.state === "loading" ? (
                  <Skeleton width={24} height={16} />
                ) : newCount ? (
                  String(newCount)
                ) : undefined
              ) : undefined
            }
            trailingTone="primary"
            chevron
            onPress={() => router.push(ROUTES[section] as never)}
          />
        ))}
      </Rows>
    </Screen>
  );
}
