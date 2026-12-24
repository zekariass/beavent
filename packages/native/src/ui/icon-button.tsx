import { radius, size as sizes } from "@beavent/ui";
import { Pressable } from "react-native";

import { useApp } from "../app-context";

import { Icon, type IconName } from "./icon";

/**
 * Icon-only control (sheet close, share, save, back): a 48 dp target around a 36 dp round `surface` button. `label` is
 * required and translated, because an icon alone says nothing to a screen reader. `variant="plain"` has no fill.
 */
export function IconButton({
  icon,
  label,
  onPress,
  variant = "surface",
  disabled,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  variant?: "surface" | "plain";
  /** Dimmed and not pressable (a pager's arrow at the first or last page); still announced, as disabled. */
  disabled?: boolean;
}) {
  const { colors } = useApp();
  const inner = 36;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={(sizes.touchTarget - inner) / 2}
      style={({ pressed }) => ({
        width: inner,
        height: inner,
        borderRadius: radius.full,
        alignItems: "center",
        justifyContent: "center",
        opacity: disabled ? 0.4 : 1,
        backgroundColor: pressed
          ? colors.surfacePressed
          : variant === "surface"
            ? colors.surface
            : "transparent",
      })}
    >
      <Icon name={icon} />
    </Pressable>
  );
}
