import { elevation, layout, space } from "@beavent/ui";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useApp } from "../app-context";

import { Button } from "./button";

export interface BarAction {
  label: string;
  onPress: () => void;
  loading?: boolean;
  disabled?: boolean;
  accessibilityLabel?: string;
}

/**
 * The bar under a screen's scroll with its one or two actions (Figma business app: Visit, Check out, Receipt, Refund
 * requests): the main action on the brand gradient at the trailing side, the quieter `secondary` beside it, equal
 * widths; a lone main action spans the width. Same surface and elevation as `StickyActionBar`, which only takes one
 * button — when that component gains a secondary action, this one goes. Put it below the `ScreenScroll`.
 */
export function ActionBar({ primary, secondary }: { primary: BarAction; secondary?: BarAction }) {
  const { colors } = useApp();
  const insets = useSafeAreaInsets();
  return (
    <View
      style={{
        backgroundColor: colors.surfaceRaised,
        ...elevation.sticky,
        paddingTop: space[3],
        paddingBottom: Math.max(insets.bottom, space[3]),
        paddingHorizontal: layout.gutter,
      }}
    >
      <View
        style={{
          alignSelf: "center",
          width: "100%",
          maxWidth: layout.maxContentWidth,
          flexDirection: "row",
          gap: space[3],
        }}
      >
        {secondary ? (
          <View style={{ flex: 1 }}>
            <Button block size="lg" variant="secondary" {...secondary} />
          </View>
        ) : null}
        <View style={{ flex: 1 }}>
          <Button block size="lg" {...primary} />
        </View>
      </View>
    </View>
  );
}
