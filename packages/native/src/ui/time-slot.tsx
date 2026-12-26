import type { DualText } from "@beavent/calendar";
import { borderWidth, radius, size as sizes, space } from "@beavent/ui";
import { Pressable, View } from "react-native";

import { useApp } from "../app-context";
import { selectionFeedback } from "../haptics";

import { Text } from "./text";

/**
 * Time slot (Figma Components › Time slot): a 48 dp-high button with the time in the person's convention on the big line
 * — Ethiopian time carries its part-of-day word ("ጠዋት 3:00") — and the other convention small underneath ("9:00 AM").
 * `value` is `formatDualTime(...)` from `@beavent/calendar`. Selected = primary fill (solid, not the gradient: a screen has
 * one gradient button); unavailable = muted text, not pressable. `fill` makes it as wide as its cell, for the even
 * three-column grid of a day's times (Figma M-BK-02). A long reading ("3:00 in the morning", a large font scale) wraps
 * onto more lines inside the button and the button grows; it is never cut off or ellipsised.
 */
export function TimeSlot({
  value,
  selected,
  disabled,
  fill,
  onPress,
}: {
  value: DualText;
  selected?: boolean;
  disabled?: boolean;
  /** Take the width of the cell it is in (an even grid of slots) instead of the content's width. */
  fill?: boolean;
  onPress: () => void;
}) {
  const { colors } = useApp();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${value.primary}, ${value.secondary}`}
      accessibilityState={{ selected: !!selected, disabled: !!disabled }}
      disabled={disabled}
      onPress={() => {
        if (!selected) selectionFeedback();
        onPress();
      }}
      style={({ pressed }) => ({
        minWidth: fill ? 0 : sizes.touchTarget * 2,
        minHeight: sizes.slot,
        // In a grid cell, every button of a row is as tall as its tallest neighbour.
        ...(fill ? { flexGrow: 1 } : null),
        paddingHorizontal: space[3],
        paddingVertical: space[1],
        borderRadius: radius.md,
        alignItems: "center",
        justifyContent: "center",
        borderWidth: borderWidth.input,
        borderColor: selected ? colors.primary : disabled ? "transparent" : colors.borderStrong,
        backgroundColor: selected
          ? colors.primary
          : disabled
            ? colors.surface
            : pressed
              ? colors.surfacePressed
              : colors.surfaceRaised,
      })}
    >
      <View style={{ alignItems: "center", alignSelf: "stretch" }}>
        <Text
          role="labelStrong"
          numeric
          style={{ textAlign: "center" }}
          tone={selected ? "onPrimary" : disabled ? "subtle" : "default"}
        >
          {value.primary}
        </Text>
        <Text
          role="caption"
          numeric
          style={{ textAlign: "center" }}
          tone={selected ? "onPrimary" : disabled ? "subtle" : "muted"}
        >
          {value.secondary}
        </Text>
      </View>
    </Pressable>
  );
}
