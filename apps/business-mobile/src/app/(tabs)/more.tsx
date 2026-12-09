import {
  Button,
  Group,
  ListRow,
  PreferencesSections,
  Screen,
  ScreenTitle,
  SignInPanel,
  SignedInSummary,
  useApp,
} from "@beavent/native";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { useAccess } from "@/access/provider";
import { useWorkspace } from "@/hooks/use-workspace";

/** More (B-5): who is signed in, "My schedule", display preferences, sign out. Customers and messages join later. */
export default function MoreScreen() {
  const app = useApp();
  const { t, signedIn } = app;
  const router = useRouter();
  const workspace = useWorkspace();
  const { value: access } = useAccess();
  // Organizers (events.manage for a business) find the events list here as well as in Check-in.
  const organizes =
    access.state === "ready" &&
    access.access.memberships.some((m) => m.isOwner || m.permissions.includes("events.manage"));
  // People who run a door (by role or assignment) find their events here, whichever tab they started on.
  const doorEvents =
    access.state === "ready" && (access.doorEvents.length > 0 || access.assignments.length > 0);
  // How many refund requests wait for an answer (only those who may answer them are told).
  const [waiting, setWaiting] = useState<{ count: number } | null>(null);
  useEffect(() => {
    if (workspace.state !== "ready") return;
    let cancelled = false;
    app.api
      .GET("/v1/orgs/{orgId}/refund-requests/waiting", {
        params: { path: { orgId: workspace.orgId } },
      })
      .then(({ data }) => !cancelled && setWaiting(data ?? null))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [app.api, workspace]);
  return (
    <Screen inTabs>
      <ScreenTitle>{t("nav.more")}</ScreenTitle>
      {signedIn === false && <SignInPanel />}
      <SignedInSummary />
      {signedIn ? (
        <Group>
          <ListRow
            title={t("mobile.more.mySchedule")}
            chevron
            onPress={() => router.push("/schedule")}
          />
          {doorEvents ? (
            <ListRow
              title={t("door.mine.title")}
              chevron
              onPress={() => router.push("/door/events")}
            />
          ) : null}
          {organizes ? (
            <ListRow title={t("events.app.title")} chevron onPress={() => router.push("/events")} />
          ) : null}
          {waiting ? (
            <ListRow
              title={
                waiting.count > 0
                  ? `${t("refundRequests.title")} (${waiting.count})`
                  : t("refundRequests.title")
              }
              chevron
              onPress={() => router.push("/refund-requests")}
            />
          ) : null}
        </Group>
      ) : null}
      <PreferencesSections />
      {signedIn && (
        <View style={{ alignItems: "center" }}>
          <Button
            variant="destructiveTertiary"
            label={t("mobile.signOut")}
            onPress={() => void app.signOut()}
          />
        </View>
      )}
    </Screen>
  );
}
