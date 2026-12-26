import { size as sizes, space } from "@beavent/ui";
import { TabList, TabSlot, TabTrigger, Tabs, type TabTriggerSlotProps } from "expo-router/ui";
import { Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useApp } from "./app-context";
import type { BeaventTabsProps, TabSpec } from "./tabs-types";
import { TAB_GAP, TabIcon } from "./ui/tab-pill";
import { Text } from "./ui/text";

/**
 * The tab bar of both mobile apps (Figma Components › Tab bar): a raised bar with a hairline on top, one column per tab
 * — a Lucide icon and a one-line label — and the active tab's icon on the brand gradient pill with its label in the
 * primary colour. Built on the headless Expo Router tabs so the bar is ours rather than the system's; it sits below the
 * screens (it does not overlay them), so screens need no bottom inset for it.
 */
export function BeaventTabs({ tabs }: BeaventTabsProps) {
  const { colors } = useApp();
  const insets = useSafeAreaInsets();
  return (
    <Tabs>
      <TabSlot style={{ flex: 1 }} />
      <TabList asChild>
        <View
          style={{
            flexDirection: "row",
            backgroundColor: colors.surfaceRaised,
            borderTopWidth: StyleSheet.hairlineWidth,
            borderTopColor: colors.border,
            paddingTop: space[2],
            paddingBottom: Math.max(insets.bottom, space[2]),
          }}
        >
          {tabs
            .filter((tab) => !tab.hidden)
            .map((tab) => (
              <TabTrigger key={tab.name} name={tab.name} href={tab.href as never} asChild>
                <TabButton tab={tab} />
              </TabTrigger>
            ))}
        </View>
      </TabList>
    </Tabs>
  );
}

function TabButton({ tab, isFocused, ref, ...props }: TabTriggerSlotProps & { tab: TabSpec }) {
  const { t } = useApp();
  return (
    // Expo SDK 58: TabTriggerSlotProps types `ref` incompatibly with Pressable's ref; keep the ref, fix the type.
    <Pressable
      {...props}
      ref={ref as unknown as React.Ref<React.ComponentRef<typeof Pressable>>}
      accessibilityRole="tab"
      accessibilityState={{ selected: !!isFocused }}
      style={{
        flex: 1,
        minHeight: sizes.tabBar - space[4],
        alignItems: "center",
        gap: TAB_GAP,
      }}
    >
      <TabIcon icon={tab.icon ?? "more"} active={!!isFocused} />
      <Text
        role="caption"
        tone={isFocused ? "primary" : "muted"}
        lines={1}
        // A tab bar does not grow with the system font size (as on the system bars): at 200 % the label would not fit
        // its column and would be cut. The icon and the 48 dp column stay, and the label is readable at 1.3x.
        maxFontSizeMultiplier={1.3}
        style={{ textAlign: "center" }}
      >
        {t(tab.label)}
      </Text>
    </Pressable>
  );
}
