import {
  Banner,
  Button,
  Group,
  ListRow,
  PreferencesSections,
  Screen,
  ScreenTitle,
  Section,
  Skeleton,
  Text,
  openWeb,
  useApp,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";

import { useMe } from "../../hooks/use-me";
import { disablePush, setBadge } from "../../lib/push";

/** Account (C-5): who is signed in, display preferences (MARKETPLACE_NAVIGATION.md §7), business link, sign out. */
export default function AccountScreen() {
  const app = useApp();
  const { t, signedIn } = app;
  const router = useRouter();
  const [unread, setUnread] = useState(0);
  const { state: me, retry } = useMe();
  const loaded = me.status === "ready" ? me.me : null;

  // The number of unread messages on the Inbox row; asked again whenever the tab is shown.
  useFocusEffect(
    useCallback(() => {
      if (!signedIn) return;
      let cancelled = false;
      app.api
        .GET("/v1/me/inbox/unread")
        .then(({ data }) => {
          if (cancelled) return;
          setUnread(data?.unread ?? 0);
          void setBadge(data?.unread ?? 0);
        })
        .catch(() => undefined);
      return () => {
        cancelled = true;
      };
    }, [app.api, signedIn]),
  );

  return (
    <Screen inTabs>
      <ScreenTitle>{t("nav.account")}</ScreenTitle>

      {signedIn === false && (
        <View style={{ gap: space[3], alignItems: "flex-start" }}>
          <Text role="title2">{t("account.signedOut.title")}</Text>
          <Text role="body" tone="muted">
            {t("account.signedOut.body")}
          </Text>
          <Button label={t("nav.signIn")} onPress={() => router.push("/sign-in")} />
        </View>
      )}

      {signedIn && (
        <View style={{ gap: space[3] }}>
          {me.status === "loading" ? (
            <Skeleton width="50%" height={24} />
          ) : loaded ? (
            <View style={{ gap: space[1] }}>
              <Text role="title1">
                {loaded.displayName ?? loaded.firstName ?? t("account.signedIn")}
              </Text>
              {loaded.phone || loaded.email ? (
                <Text role="label" tone="muted" numeric>
                  {loaded.phone ?? loaded.email}
                </Text>
              ) : null}
            </View>
          ) : (
            <>
              <Banner tone={me.status === "offline" ? "warning" : "danger"}>
                {me.status === "offline" ? t("error.offline") : t("account.profile.error")}
              </Banner>
              <View style={{ alignItems: "flex-start" }}>
                <Button variant="secondary" size="sm" label={t("action.retry")} onPress={retry} />
              </View>
            </>
          )}
        </View>
      )}

      {signedIn && (
        <Section title={t("account.security.title")}>
          <Group>
            {/* Changing a sign-in needs the API (a code is sent), so offline the rows stay and say why. */}
            <ListRow
              title={t("account.phone.row")}
              subtitle={loaded ? undefined : t("account.security.needsConnection")}
              trailing={loaded ? (loaded.phone ?? t("account.phone.none")) : undefined}
              chevron={!!loaded}
              onPress={loaded ? () => router.push("/security/phone") : undefined}
            />
            <ListRow
              title={loaded && !loaded.email ? t("account.email.add") : t("account.email.row")}
              subtitle={
                !loaded
                  ? t("account.security.needsConnection")
                  : loaded.email
                    ? loaded.emailVerified
                      ? loaded.email
                      : `${loaded.email}. ${t("account.email.unverified")}`
                    : undefined
              }
              chevron={!!loaded}
              onPress={loaded ? () => router.push("/security/email") : undefined}
            />
            <ListRow
              title={t("account.devices.row")}
              chevron
              onPress={() => router.push("/security/devices")}
            />
            <ListRow
              title={t("yourData.row")}
              subtitle={t("yourData.row.subtitle")}
              chevron
              onPress={() => router.push("/security/data")}
            />
          </Group>
        </Section>
      )}

      {signedIn && (
        <Section>
          <Group>
            <ListRow
              title={t("inbox.title")}
              trailing={unread > 0 ? String(unread) : undefined}
              trailingTone="strong"
              accessibilityLabel={unread > 0 ? t("inbox.navUnread", { count: unread }) : undefined}
              chevron
              onPress={() => router.push("/inbox")}
            />
            <ListRow
              title={t("following.title")}
              chevron
              onPress={() => router.push("/following")}
            />
            <ListRow
              title={t("notifications.title")}
              chevron
              onPress={() => router.push("/notifications")}
            />
            <ListRow
              title={t("reviews.page.title")}
              chevron
              onPress={() => router.push("/reviews")}
            />
            <ListRow
              title={t("giftcards.title")}
              chevron
              onPress={() => router.push("/gift-cards")}
            />
          </Group>
        </Section>
      )}

      <PreferencesSections />

      <Section>
        <Group>
          <ListRow title={t("help.row")} chevron onPress={() => router.push("/help")} />
        </Group>
      </Section>

      <Section title={t("account.forBusiness")}>
        <Group>
          {/* Business tools live in the separate Beavent Business app; the web console is the way in from here. */}
          <ListRow
            title={t("account.business.row")}
            subtitle={t("account.business.subtitle")}
            chevron
            onPress={() => void openWeb("/business")}
          />
        </Group>
      </Section>

      {signedIn && (
        <View style={{ alignItems: "center" }}>
          {/* The button aligns itself to the start; its own wrapper is what the row centres (Figma M-AC-01). */}
          <View>
            <Button
              variant="destructiveTertiary"
              label={t("mobile.signOut")}
              onPress={() =>
                // The phone stops getting this person's pushes first (needs the session), but never holds sign-out up.
                void Promise.race([
                  disablePush(app.api),
                  new Promise((resolve) => setTimeout(resolve, 3000)),
                ]).then(() => app.signOut())
              }
            />
          </View>
        </View>
      )}
    </Screen>
  );
}
