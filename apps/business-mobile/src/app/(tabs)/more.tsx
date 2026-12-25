import {
  Button,
  openWeb,
  Screen,
  ScreenTitle,
  SignInPanel,
  Skeleton,
  Text,
  useApp,
  PreferencesRows,
  Row,
  Rows,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { useAccess } from "@/access/provider";
import { PushSection } from "@/components/push-section";
import { useWorkspace } from "@/hooks/use-workspace";
import { disablePush } from "@/lib/push";
import { canSeeClients, canSeePayouts, canSeeReviews, canSeeWaitlist } from "@/logic/access";
import { showsVendorEntry } from "@/logic/vendors";
import { useUnread } from "@/hooks/use-unread";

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
  // Businesses with the VENDOR capability (event services: quotes, bookings, availability) for members with a vendor right.
  const vendor = access.state === "ready" && showsVendorEntry(access.access);
  // People who run a door (by role or assignment) find their events here, whichever tab they started on.
  const doorEvents =
    access.state === "ready" && (access.doorEvents.length > 0 || access.assignments.length > 0);
  // Clients and the waitlist, for the roles that may see them; the number of unread messages on the inbox row.
  const clients = access.state === "ready" && canSeeClients(access.access);
  const waitlist = access.state === "ready" && canSeeWaitlist(access.access);
  // Reviews of the business's places (answer, report) and its earnings (read only), for the roles that hold the right.
  const reviews = access.state === "ready" && canSeeReviews(access.access);
  const earnings = access.state === "ready" && canSeePayouts(access.access);
  const unread = useUnread();
  // How many refund requests wait for an answer (only those who may answer them are told).
  const [waiting, setWaiting] = useState<{ count: number } | null>(null);
  // Who is signed in: name and phone or email from `/v1/me`.
  const [who, setWho] = useState<{ name?: string; contact?: string } | null>(null);
  useEffect(() => {
    if (!signedIn) return;
    let cancelled = false;
    void app.api.GET("/v1/me").then(({ data }) => {
      if (cancelled || !data) return;
      setWho({ name: data.displayName ?? data.firstName, contact: data.phone ?? data.email });
    });
    return () => {
      cancelled = true;
    };
  }, [signedIn, app.api]);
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
      <View style={{ gap: space[3] }}>
        <ScreenTitle>{t("nav.more")}</ScreenTitle>
        {signedIn ? (
          <View style={{ gap: space[1] }}>
            {who ? (
              <>
                <Text role="title1">{who.name ?? t("account.signedIn")}</Text>
                <Text role="bodySmall" tone="muted" numeric>
                  {[who.contact, workspace.state === "ready" ? workspace.orgName : null]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
              </>
            ) : (
              <Skeleton width="50%" height={24} />
            )}
          </View>
        ) : null}
      </View>
      {signedIn === false && <SignInPanel />}
      {signedIn ? (
        <Rows>
          <Row
            title={t("mobile.more.mySchedule")}
            subtitle={t("mobile.more.myScheduleHint")}
            chevron
            onPress={() => router.push("/schedule")}
          />
          <Row
            title={t("inbox.title")}
            subtitle={t("business-app-gaps.inbox.intro")}
            trailing={unread > 0 ? String(unread) : undefined}
            trailingTone="primary"
            accessibilityLabel={unread > 0 ? t("inbox.navUnread", { count: unread }) : undefined}
            chevron
            onPress={() => router.push("/inbox")}
          />
          {clients ? (
            <Row
              title={t("portal.nav.clients")}
              subtitle={t("business-app-gaps.clients.hint")}
              chevron
              onPress={() => router.push("/clients")}
            />
          ) : null}
          {waitlist ? (
            <Row
              title={t("portal.waitlist.title")}
              subtitle={t("business-app-gaps.waitlist.hint")}
              chevron
              onPress={() => router.push("/waitlist")}
            />
          ) : null}
          {reviews ? (
            <Row
              title={t("portal.reviews.title")}
              subtitle={t("business-app-gaps2.reviews.hint")}
              chevron
              onPress={() => router.push("/reviews")}
            />
          ) : null}
          {earnings ? (
            <Row
              title={t("earnings.title")}
              subtitle={t("business-app-gaps2.earnings.hint")}
              chevron
              onPress={() => router.push("/earnings")}
            />
          ) : null}
          {doorEvents ? (
            <Row
              title={t("door.mine.title")}
              trailing={access.state === "ready" ? String(access.doorEvents.length) : undefined}
              chevron
              onPress={() => router.push("/door/events")}
            />
          ) : null}
          {organizes ? (
            <Row
              title={t("events.app.title")}
              subtitle={t("mobile.more.eventsHint")}
              chevron
              onPress={() => router.push("/events")}
            />
          ) : null}
          {vendor ? (
            <Row
              title={t("vendorConsole.title")}
              subtitle={t("vendorConsole.moreHint")}
              chevron
              onPress={() => router.push("/vendors")}
            />
          ) : null}
          {waiting ? (
            <Row
              title={t("refundRequests.title")}
              trailing={waiting.count > 0 ? String(waiting.count) : undefined}
              trailingTone="primary"
              chevron
              onPress={() => router.push("/refund-requests")}
            />
          ) : null}
          {/* Download, pause or delete the person's own account: on the website (B6), signed in there by phone. */}
          <Row
            title={t("yourData.row")}
            subtitle={t("yourData.row.web")}
            chevron
            onPress={() => void openWeb(`/${app.language}/account/data`)}
          />
        </Rows>
      ) : null}
      <PushSection />
      <PreferencesRows />
      {signedIn && (
        <View style={{ alignItems: "flex-start" }}>
          <Button
            flush
            variant="destructiveTertiary"
            label={t("mobile.signOut")}
            onPress={() =>
              // The phone stops getting this person's notices first (needs the session), but never holds sign-out up.
              void Promise.race([
                disablePush(app.api),
                new Promise((resolve) => setTimeout(resolve, 3000)),
              ]).then(() => app.signOut())
            }
          />
        </View>
      )}
    </Screen>
  );
}
