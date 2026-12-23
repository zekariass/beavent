import { borderWidth, radius, space } from "@beavent/ui";
import { Pressable } from "react-native";

import { useApp } from "../app-context";
import { selectionFeedback } from "../haptics";

import { Text } from "./text";

/**
 * Date pill (Figma Components › Date strip): weekday small, the day number large, the other calendar's date small
 * ("ታኅ 14"). Selected = solid primary with white text; a day without times (`empty`) is muted but still pressable, so
 * the person can see it is empty. `label` is the spoken date. Put them in a horizontal scroll with 8 dp gaps.
 */
export function DatePill({
  weekday,
  day,
  other,
  selected,
  empty,
  today,
  label,
  onPress,
}: {
  weekday: string;
  day: string;
  other: string;
  selected: boolean;
  empty?: boolean;
  /** Today gets a strong outline when it is not the selected day. */
  today?: boolean;
  label: string;
  onPress: () => void;
}) {
  const { colors } = useApp();
  const tone = selected ? "onPrimary" : empty ? "subtle" : "default";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={() => {
        if (!selected) selectionFeedback();
        onPress();
      }}
      style={({ pressed }) => ({
        minWidth: 56,
        minHeight: 72,
        paddingHorizontal: space[2],
        paddingVertical: space[2],
        borderRadius: radius.md,
        alignItems: "center",
        justifyContent: "center",
        borderWidth: today && !selected ? borderWidth.selected : borderWidth.input,
        borderColor: selected
          ? colors.primary
          : today
            ? colors.text
            : empty
              ? colors.border
              : colors.borderStrong,
        backgroundColor: selected
          ? colors.primary
          : pressed
            ? colors.surfacePressed
            : colors.surfaceRaised,
      })}
    >
      <Text role="caption" tone={selected ? "onPrimary" : empty ? "subtle" : "muted"}>
        {weekday}
      </Text>
      <Text role="title1" tone={tone} numeric>
        {day}
      </Text>
      <Text role="caption" tone={selected ? "onPrimary" : "subtle"} numeric>
        {other}
      </Text>
    </Pressable>
  );
}
