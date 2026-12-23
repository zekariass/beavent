import { borderWidth, radius, size as sizes } from "@beavent/ui";
import { Pressable } from "react-native";

import { useApp } from "../app-context";
import { selectionFeedback } from "../haptics";

import { Icon, type IconName } from "./icon";
import { Text } from "./text";

const PADDING = 14;

/**
 * Choice chip (Figma Components › Chip): 36 dp pill on a raised fill with a hairline border; selected = primarySubtle
 * fill, 1.5 dp primary border and primary text. An optional leading icon (filters). Filters are chip groups on one sheet.
 */
export function Chip({
  label,
  selected,
  onPress,
  icon,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  icon?: IconName;
}) {
  const { colors } = useApp();
  const border = selected ? borderWidth.selected : borderWidth.input;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={() => {
        if (!selected) selectionFeedback();
        onPress();
      }}
      hitSlop={(sizes.touchTarget - sizes.chip) / 2}
      style={({ pressed }) => ({
        minHeight: sizes.chip,
        paddingHorizontal: PADDING - border,
        borderRadius: radius.full,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        borderWidth: border,
        borderColor: selected ? colors.primary : colors.border,
        backgroundColor: selected
          ? colors.primarySubtle
          : pressed
            ? colors.surfacePressed
            : colors.surfaceRaised,
      })}
    >
      {icon ? <Icon name={icon} size="sm" tone={selected ? "primary" : "text"} /> : null}
      <Text role={selected ? "labelStrong" : "label"} tone={selected ? "primary" : "default"}>
        {label}
      </Text>
    </Pressable>
  );
}
