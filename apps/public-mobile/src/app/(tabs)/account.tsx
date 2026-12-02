import {
  Button,
  Group,
  ListRow,
  PreferencesSections,
  Screen,
  ScreenTitle,
  Section,
  SignedInSummary,
  Text,
  openWeb,
  useApp,
} from "@beavent/native";
import { space } from "@beavent/ui";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";

import { disablePush } from "../../lib/push";

/** Account (C-5): who is signed in, display preferences (MARKETPLACE_NAVIGATION.md §7), business link, sign out. */
export default function AccountScreen() {
  const app = useApp();
  const { t, signedIn } = app;
  const router = useRouter();
  const [unread, setUnread] = useState(0);

  // The number of unread messages on the Inbox row; asked again whenever the tab is shown.
  useFocusEffect(
    useCallback(() => {
      if (!signedIn) return;
      let cancelled = false;
      app.api
        .GET("/v1/me/inbox/unread")
        .then(({ data }) => !cancelled && setUnread(data?.unread ?? 0))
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
      <SignedInSummary />

      {signedIn && (
        <Section>
          <Group>
            <ListRow
              title={t("inbox.title")}
              trailing={unread > 0 ? String(unread) : undefined}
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
          </Group>
        </Section>
      )}

      <PreferencesSections />

      <Section title={t("account.forBusiness")}>
        <Group>
          {/* Business tools live in the separate Beavent Business app; the web console is the way in from here. */}
          <ListRow
            title={t("account.business.row")}
            chevron
            onPress={() => void openWeb("/business")}
          />
        </Group>
      </Section>

      {signedIn && (
        <View style={{ alignItems: "center" }}>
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
      )}
    </Screen>
  );
}
