import { breakpoints, gradient, layout, radius, size, space } from "@beavent/ui";
import { TabList, TabSlot, TabTrigger, Tabs, type TabTriggerSlotProps } from "expo-router/ui";
import { LinearGradient } from "expo-linear-gradient";
import { Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";

import { useApp } from "./app-context";
import type { BeaventTabsProps } from "./tabs-types";
import { Text } from "./ui/text";

/**
 * Web build of the apps: a token-styled top bar with the same tabs as the native apps (active tab = gradient pill).
 * On a phone width the title sits above the tabs and the tabs share the row equally; when the labels do not fit (long
 * words, large text) the row scrolls sideways instead of wrapping a tab onto a second line or cutting a label.
 */
export function BeaventTabs({ tabs, title }: BeaventTabsProps) {
  const { t, colors } = useApp();
  const compact = useWindowDimensions().width < breakpoints.medium;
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
              flexDirection: compact ? "column" : "row",
              alignItems: compact ? "stretch" : "center",
              gap: compact ? 0 : space[2],
              alignSelf: "center",
              width: "100%",
              maxWidth: layout.maxContentWidth,
              paddingHorizontal: layout.gutter,
              paddingVertical: space[2],
            }}
          >
            <Text
              role="headline"
              style={{
                marginEnd: compact ? 0 : "auto",
                flexShrink: 0,
                paddingVertical: compact ? space[1] : 0,
              }}
            >
              {title ?? t("app.name")}
            </Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={{ flexGrow: 0, flexShrink: 1 }}
              contentContainerStyle={{ flexGrow: compact ? 1 : 0, gap: space[2] }}
            >
              {tabs
                .filter((tab) => !tab.hidden)
                .map((tab) => (
                  <TabTrigger key={tab.name} name={tab.name} href={tab.href as never} asChild>
                    <TabButton>{t(tab.label)}</TabButton>
                  </TabTrigger>
                ))}
            </ScrollView>
          </View>
        </View>
      </TabList>
      <TabSlot style={{ flex: 1 }} />
    </Tabs>
  );
}

function TabButton({ children, isFocused, ref, ...props }: TabTriggerSlotProps) {
  const { colors } = useApp();
  const compact = useWindowDimensions().width < breakpoints.medium;
  return (
    // Expo SDK 58: TabTriggerSlotProps types `ref` incompatibly with Pressable's ref; keep the ref, fix the type.
    <Pressable
      {...props}
      ref={ref as unknown as React.Ref<React.ComponentRef<typeof Pressable>>}
      accessibilityState={{ selected: !!isFocused }}
      style={({ pressed }) => ({
        minHeight: size.touchTarget,
        justifyContent: "center",
        alignItems: "center",
        // Equal shares of a phone-width row; never squeezed below the label, so a word is never cut or wrapped.
        flexGrow: compact ? 1 : 0,
        flexShrink: 0,
        paddingHorizontal: compact ? space[3] : space[4],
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
