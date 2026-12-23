import { borderWidth, radius, size as sizes } from "@beavent/ui";
import { useEffect } from "react";
import { I18nManager, Pressable, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { useApp } from "../app-context";
import { selectionFeedback } from "../haptics";

import { Icon } from "./icon";

/**
 * Radio, checkbox and switch (Figma Selection and code entry). Each is the visual only: inside a row they are driven by the
 * row (`OptionRow`, `CheckRow`, `SwitchRow`); `Switch` also works alone with `onValueChange` and a translated `label`.
 */
export function Radio({ selected }: { selected: boolean }) {
  const { colors } = useApp();
  return (
    <View
      style={{
        width: sizes.control,
        height: sizes.control,
        borderRadius: radius.full,
        borderWidth: borderWidth.selected,
        borderColor: selected ? colors.primary : colors.borderStrong,
        backgroundColor: colors.surfaceRaised,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {selected && (
        <View
          style={{
            width: 12,
            height: 12,
            borderRadius: radius.full,
            backgroundColor: colors.primary,
          }}
        />
      )}
    </View>
  );
}

export function Checkbox({ checked }: { checked: boolean }) {
  const { colors } = useApp();
  return (
    <View
      style={{
        width: sizes.control,
        height: sizes.control,
        borderRadius: radius.sm,
        borderWidth: borderWidth.selected,
        borderColor: checked ? colors.primary : colors.borderStrong,
        backgroundColor: checked ? colors.primary : colors.surfaceRaised,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {checked && <Icon name="check" size="sm" tone="onPrimary" />}
    </View>
  );
}

/**
 * Switch: 52 × 32 track (primary when on, strong border colour when off) with a 24 dp thumb. Standalone use needs
 * `onValueChange` and `label`; inside a `SwitchRow` the row handles both.
 */
export function Switch({
  value,
  onValueChange,
  label,
  disabled,
}: {
  value: boolean;
  onValueChange?: (value: boolean) => void;
  label?: string;
  disabled?: boolean;
}) {
  const { colors } = useApp();
  const reduced = useReducedMotion();
  const { width, height } = sizes.switch;
  const inset = 4;
  const travel = width - height;
  const position = useSharedValue(value ? 1 : 0);
  useEffect(() => {
    position.value = reduced ? (value ? 1 : 0) : withTiming(value ? 1 : 0, { duration: 120 });
  }, [value, reduced, position]);
  const direction = I18nManager.isRTL ? -1 : 1;
  const thumb = useAnimatedStyle(() => ({
    transform: [{ translateX: direction * position.value * travel }],
  }));
  const track = (
    <View
      style={{
        width,
        height,
        borderRadius: radius.full,
        justifyContent: "center",
        paddingHorizontal: inset,
        backgroundColor: value ? colors.primary : colors.borderStrong,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <Animated.View
        style={[
          {
            width: height - inset * 2,
            height: height - inset * 2,
            borderRadius: radius.full,
            backgroundColor: value ? colors.onPrimary : colors.surfaceRaised,
          },
          thumb,
        ]}
      />
    </View>
  );
  if (!onValueChange) return track;
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled: !!disabled }}
      disabled={disabled}
      hitSlop={(sizes.touchTarget - height) / 2}
      onPress={() => {
        selectionFeedback();
        onValueChange(!value);
      }}
    >
      {track}
    </Pressable>
  );
}
