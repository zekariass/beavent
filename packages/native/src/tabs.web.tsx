import { gradient, layout, radius, space } from "@beavent/ui";
import { TabList, TabSlot, TabTrigger, Tabs, type TabTriggerSlotProps } from "expo-router/ui";
import { LinearGradient } from "expo-linear-gradient";
import { Pressable, StyleSheet, View } from "react-native";

import { useApp } from "./app-context";
import type { BeaventTabsProps } from "./tabs-types";
import { Text } from "./ui/text";

/** Web build of the apps: a token-styled top bar with the same tabs as the native apps (active tab = gradient pill). */
export function BeaventTabs({ tabs, title }: BeaventTabsProps) {
  const { t, colors } = useApp();
  return (
    <Tabs>
      <TabList asChild>
        <View
          style={{
            borderBottomWidth: StyleSheet.hairlineWidth,
            borderBottomColor: colors.border,
            backgroundColor: colors.surfaceRaised,
          }}
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              // The business app has five tabs (DD13): on a phone width they wrap under the title instead of running off.
              flexWrap: "wrap",
              gap: space[2],
              alignSelf: "center",
              width: "100%",
              maxWidth: layout.maxContentWidth,
              paddingHorizontal: layout.gutter,
              paddingVertical: space[2],
            }}
          >
            <Text role="headline" style={{ marginEnd: "auto", flexShrink: 0 }}>
              {title ?? t("app.name")}
            </Text>
            {tabs
              .filter((tab) => !tab.hidden)
              .map((tab) => (
                <TabTrigger key={tab.name} name={tab.name} href={tab.href as never} asChild>
                  <TabButton>{t(tab.label)}</TabButton>
                </TabTrigger>
              ))}
          </View>
        </View>
      </TabList>
      <TabSlot style={{ flex: 1 }} />
    </Tabs>
  );
}

function TabButton({ children, isFocused, ref, ...props }: TabTriggerSlotProps) {
  const { colors } = useApp();
  return (
    // Expo SDK 58: TabTriggerSlotProps types `ref` incompatibly with Pressable's ref; keep the ref, fix the type.
    <Pressable
      {...props}
      ref={ref as unknown as React.Ref<React.ComponentRef<typeof Pressable>>}
      accessibilityState={{ selected: !!isFocused }}
      style={({ pressed }) => ({
        minHeight: 36,
        justifyContent: "center",
        paddingHorizontal: space[4],
        borderRadius: radius.full,
        overflow: "hidden",
        backgroundColor: !isFocused && pressed ? colors.surfacePressed : "transparent",
      })}
    >
      {isFocused && (
        <LinearGradient
          colors={gradient.colors}
          locations={gradient.locations}
          start={gradient.horizontal.start}
          end={gradient.horizontal.end}
          style={StyleSheet.absoluteFill}
        />
      )}
      <Text role={isFocused ? "labelStrong" : "label"} tone={isFocused ? "onGradient" : "muted"}>
        {children}
      </Text>
    </Pressable>
  );
}
