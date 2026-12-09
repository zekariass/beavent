import { layout, space } from "@beavent/ui";
import { useApp } from "@beavent/native";
import type { ReactNode } from "react";
import { View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

/** Height a scrolling screen leaves under its content so the last row is not hidden behind the sticky bar. */
export const STICKY_BAR_SPACE = 88;

/**
 * The bar fixed to the bottom of a flow or an event page (frames B4, B5, EV1 to EV4): safe area under it, one primary action
 * in it. The summary (count and price) goes on the left and the action on the right, or the children fill the bar.
 */
export function StickyBar({ children, note }: { children: ReactNode; note?: ReactNode }) {
  const { colors } = useApp();
  return (
    <SafeAreaView
      edges={["bottom"]}
      style={{
        position: "absolute",
        start: 0,
        end: 0,
        bottom: 0,
        backgroundColor: colors.background,
        borderTopWidth: 1,
        borderTopColor: colors.border,
        paddingHorizontal: layout.gutter,
        paddingTop: space[3],
        paddingBottom: space[3],
        gap: space[2],
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: space[4] }}>{children}</View>
      {note}
    </SafeAreaView>
  );
}
