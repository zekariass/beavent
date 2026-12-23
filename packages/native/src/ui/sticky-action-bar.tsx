import { elevation, layout, space } from "@beavent/ui";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useApp } from "../app-context";

import { Button } from "./button";
import { Text } from "./text";

/**
 * Sticky action bar (Figma Components › Sticky action bar): the price and a one-line summary on the left, the one main
 * button on the right; without a price the button spans the width ("Continue"). `raised` surface with the upward
 * `sticky` elevation, safe-area aware. Put it below the screen's scroll view (a flex column), not over the content.
 * The price comes from `formatDisplay` (all-in, no `.00`); the summary reads "2 services · 1 h 45 min".
 */
export function StickyActionBar({
  price,
  summary,
  label,
  onPress,
  disabled,
  loading,
}: {
  price?: string;
  summary?: string;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
}) {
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
          alignItems: "center",
          gap: space[4],
        }}
      >
        {price ? (
          <View style={{ flex: 1 }}>
            <Text role="title2" numeric>
              {price}
            </Text>
            {summary ? (
              <Text role="caption" tone="muted" numeric lines={2}>
                {summary}
              </Text>
            ) : null}
          </View>
        ) : null}
        <View style={price ? undefined : { flex: 1 }}>
          <Button
            label={label}
            onPress={onPress}
            disabled={disabled}
            loading={loading}
            block={!price}
            size={price ? "md" : "lg"}
          />
        </View>
      </View>
    </View>
  );
}
