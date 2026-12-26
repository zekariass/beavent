import { breakpoints, gradient, layout, radius, size, space } from "@beavent/ui";
import { TabList, TabSlot, TabTrigger, Tabs, type TabTriggerSlotProps } from "expo-router/ui";
import { LinearGradient } from "expo-linear-gradient";
import { Pressable, StyleSheet, View, useWindowDimensions, type ViewStyle } from "react-native";

import { useApp } from "./app-context";
import type { BeaventTabsProps } from "./tabs-types";
import { Text } from "./ui/text";

/**
 * Web build of the apps: a token-styled top bar with the same tabs as the native apps (active tab = gradient pill).
 * Expo Router finds the tabs only among the direct children of the `TabList` element (or of the single element it
 * wraps with `asChild`), and `TabList` must be a direct child of `Tabs`: so the bar cannot be wrapped in layout views.
 * Wide screens: one flat row, the title and the tabs side by side. Phone width: the title above, then a row of tabs
 * that share the width equally and, when the labels do not fit (the business app has five), scrolls sideways; a tab is
 * never wrapped onto a line of its own and a label is never cut.
 */
export function BeaventTabs({ tabs, title }: BeaventTabsProps) {
  const { t, colors } = useApp();
  const { width } = useWindowDimensions();
  const compact = width < breakpoints.medium;
  // The bar spans the window; its content keeps to the content column.
  const inset = Math.max(layout.gutter, (width - layout.maxContentWidth) / 2 + layout.gutter);
  const buttons = tabs
    .filter((tab) => !tab.hidden)
    .map((tab) => (
      <TabTrigger key={tab.name} name={tab.name} href={tab.href as never} asChild>
        <TabButton>{t(tab.label)}</TabButton>
      </TabTrigger>
    ));
  const bar = {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
    backgroundColor: colors.surfaceRaised,
  } as const;
  const column = {
    alignSelf: "center",
    width: "100%",
    maxWidth: layout.maxContentWidth,
    paddingHorizontal: layout.gutter,
  } as const;
  // A row that scrolls sideways when its tabs do not fit. `TabList asChild` hands its own layout styles to the single
  // child, which a ScrollView refuses, so the child is a View with the web's own overflow (this file is web-only).
  const scrolling = {
    overflowX: "auto",
    overflowY: "hidden",
    scrollbarWidth: "none",
  } as ViewStyle;
  const heading = title ?? t("app.name");
  return (
    <Tabs>
      {compact ? (
        <View style={{ backgroundColor: colors.surfaceRaised }}>
          <View style={[column, { paddingTop: space[2], paddingBottom: space[1] }]}>
            <Text role="headline">{heading}</Text>
          </View>
        </View>
      ) : null}
      <TabList asChild>
        {compact ? (
          <View
            style={{
              ...bar,
              ...scrolling,
              flexDirection: "row",
              columnGap: space[1],
              paddingHorizontal: layout.gutter,
              paddingBottom: space[2],
            }}
          >
            {buttons}
          </View>
        ) : (
          <View
            style={{
              ...bar,
              paddingHorizontal: inset,
              flexDirection: "row",
              alignItems: "center",
              columnGap: space[2],
              paddingVertical: space[2],
            }}
          >
            <Text role="headline" style={{ marginEnd: "auto", flexShrink: 0 }}>
              {heading}
            </Text>
            {buttons}
          </View>
        )}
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
