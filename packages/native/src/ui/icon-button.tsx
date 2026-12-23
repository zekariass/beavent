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
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  variant?: "surface" | "plain";
}) {
  const { colors } = useApp();
  const inner = 36;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={(sizes.touchTarget - inner) / 2}
      style={({ pressed }) => ({
        width: inner,
        height: inner,
        borderRadius: radius.full,
        alignItems: "center",
        justifyContent: "center",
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
