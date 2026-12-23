import { elevation, layout, space } from "@beavent/ui";
import { useApp } from "@beavent/native";
import type { ReactNode } from "react";
import { View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

/**
 * Space a scrolling screen leaves under its content for the bar. The bar is a footer in the screen's column (Figma
 * Sticky action bar), not an overlay, so none is needed; kept so callers need not change.
 */
export const STICKY_BAR_SPACE = 0;

/**
 * The footer of a flow screen (Figma Sticky action bar): `raised` surface with the upward sticky elevation, safe area
 * under it, one primary action in it. The summary (count and price) goes on the left and the action on the right, or the
 * children fill the bar. Put it after the screen in a `flex: 1` column.
 */
export function StickyBar({ children, note }: { children: ReactNode; note?: ReactNode }) {
  const { colors } = useApp();
  return (
    <SafeAreaView
      edges={["bottom"]}
      style={{
        backgroundColor: colors.surfaceRaised,
        ...elevation.sticky,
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
