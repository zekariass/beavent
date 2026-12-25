import { IconButton, Text, useApp } from "@beavent/native";
import { useRouter } from "expo-router";
import { View } from "react-native";

import { useUnread } from "@/hooks/use-unread";

/** The bell of Today: opens the inbox; the number of unread messages sits on it and is in its spoken label. */
export function InboxBell() {
  const { t, colors } = useApp();
  const router = useRouter();
  const unread = useUnread();
  return (
    <View>
      <IconButton
        icon="bell"
        label={unread > 0 ? t("inbox.navUnread", { count: unread }) : t("inbox.nav")}
        onPress={() => router.push("/inbox")}
      />
      {unread > 0 ? (
        <View
          pointerEvents="none"
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
          style={{
            position: "absolute",
            top: -4,
            end: -4,
            minWidth: 18,
            height: 18,
            paddingHorizontal: 4,
            borderRadius: 9,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: colors.primary,
          }}
        >
          <Text role="caption" tone="onPrimary" numeric>
            {unread > 99 ? "99+" : String(unread)}
          </Text>
        </View>
      ) : null}
    </View>
  );
}
