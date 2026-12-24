import { layout, space } from "@beavent/ui";
import type { ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { SafeAreaView, type Edge } from "react-native-safe-area-context";

import { TAB_BAR_INSET } from "../constants/layout";
import { useApp } from "../app-context";

import { Button } from "./button";
import { Text } from "./text";

/**
 * A screen: background, safe areas, 16 dp gutters, centred at 800 dp on wide screens, one vertical scroll, 32 dp
 * between sections. `inTabs` pads for the native tab bar; `edges` is empty under a native stack header.
 *
 * `header` is a fixed band above the scroll (Explore's location, search and scope tabs, which stay put). With
 * `scroll={false}` the children are not wrapped in a scroll view: they bring their own `ScreenScroll`s, one per scope,
 * so each keeps its own scroll position.
 */
export function Screen({
  children,
  inTabs,
  edges = ["top"],
  header,
  scroll = true,
}: {
  children: ReactNode;
  inTabs?: boolean;
  edges?: Edge[];
  header?: ReactNode;
  scroll?: boolean;
}) {
  const { colors } = useApp();
  return (
    <SafeAreaView edges={edges} style={{ flex: 1, backgroundColor: colors.background }}>
      {header ? (
        <View
          style={{
            alignSelf: "center",
            width: "100%",
            maxWidth: layout.maxContentWidth,
            paddingHorizontal: layout.gutter,
            paddingTop: space[4],
          }}
        >
          {header}
        </View>
      ) : null}
      {scroll ? (
        <ScreenScroll inTabs={inTabs} top={!header}>
          {children}
        </ScreenScroll>
      ) : (
        children
      )}
    </SafeAreaView>
  );
}

/** The scrolling body of a screen (see `Screen`). `hidden` keeps it mounted, with its scroll position, but out of view. */
export function ScreenScroll({
  children,
  inTabs,
  hidden,
  top = false,
}: {
  children: ReactNode;
  inTabs?: boolean;
  hidden?: boolean;
  /** Pad the top (when nothing is above the scroll). */
  top?: boolean;
}) {
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      style={hidden ? { display: "none" } : { flex: 1 }}
      contentContainerStyle={{
        alignSelf: "center",
        width: "100%",
        maxWidth: layout.maxContentWidth,
        paddingHorizontal: layout.gutter,
        paddingTop: top ? space[4] : layout.sectionGap / 2,
        paddingBottom: layout.sectionGap + (inTabs ? TAB_BAR_INSET : 0),
        gap: layout.sectionGap,
      }}
    >
      {children}
    </ScrollView>
  );
}

/** Screen title for tab roots: the `display` role (Fraunces 32), left-aligned. */
export function ScreenTitle({ children }: { children: string }) {
  return (
    <Text role="display" accessibilityRole="header">
      {children}
    </Text>
  );
}

/** A section: title2 heading, 12 dp, content. No background or border (DD9). */
export function Section({
  title,
  action,
  children,
}: {
  title?: string;
  action?: { label: string; onPress: () => void };
  children: ReactNode;
}) {
  return (
    <View style={{ gap: layout.titleGap }}>
      {(title || action) && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}>
          {title && (
            <Text role="title2" accessibilityRole="header" style={{ flex: 1 }}>
              {title}
            </Text>
          )}
          {action && (
            // Without a title the action opens the section at the start edge: its label lines up with the gutter.
            <Button
              variant="tertiary"
              size="sm"
              flush={!title}
              label={action.label}
              onPress={action.onPress}
            />
          )}
        </View>
      )}
      {children}
    </View>
  );
}
