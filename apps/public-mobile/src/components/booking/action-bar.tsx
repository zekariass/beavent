import { Button, Text, useApp } from "@beavent/native";
import { layout, space } from "@beavent/ui";
import { View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

/** Height a screen leaves under its content so the bar never hides the last row. */
export const ACTION_BAR_SPACE = 72;

/**
 * The bar at the foot of a flow step (Figma B10): what the choice is on the left (the chosen time, both calendars), the
 * one primary action on the right. Shared by booking and rescheduling.
 */
export function ActionBar({
  title,
  caption,
  label,
  disabled,
  loading,
  onPress,
}: {
  title: string;
  caption: string;
  label: string;
  disabled?: boolean;
  loading?: boolean;
  onPress: () => void;
}) {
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
        paddingVertical: space[3],
        flexDirection: "row",
        alignItems: "center",
        gap: space[4],
      }}
    >
      <View style={{ flex: 1 }}>
        <Text role="bodyStrong" numeric>
          {title}
        </Text>
        <Text role="caption" tone="muted">
          {caption}
        </Text>
      </View>
      <Button label={label} disabled={disabled} loading={loading} onPress={onPress} />
    </SafeAreaView>
  );
}
