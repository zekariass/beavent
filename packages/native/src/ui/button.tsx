import { gradient, radius, size as sizes, space, type ColorToken } from "@beavent/ui";
import { LinearGradient } from "expo-linear-gradient";
import { ActivityIndicator, Pressable, StyleSheet, View, type PressableProps } from "react-native";

import { useApp } from "../app-context";

import { Icon, type IconName } from "./icon";
import { Text, type TextTone } from "./text";

export type ButtonVariant =
  "primary" | "secondary" | "tertiary" | "destructive" | "destructiveTertiary";
export type ButtonSize = "lg" | "md" | "sm";

const FILL: Record<
  ButtonVariant,
  {
    rest?: ColorToken;
    pressed?: ColorToken;
    border?: ColorToken;
    label: TextTone;
    spinner: ColorToken;
  }
> = {
  // Primary is the brand gradient (drawn separately); `pressed` is only the fallback when the gradient is off.
  primary: { label: "onGradient", spinner: "onGradient" },
  secondary: {
    rest: "surfaceRaised",
    pressed: "surfacePressed",
    border: "borderStrong",
    label: "default",
    spinner: "text",
  },
  tertiary: { pressed: "primarySubtle", label: "primary", spinner: "primary" },
  destructive: { rest: "danger", pressed: "danger", label: "onDanger", spinner: "onDanger" },
  destructiveTertiary: { pressed: "dangerSubtle", label: "danger", spinner: "danger" },
};

const PADDING: Record<ButtonSize, number> = { lg: space[6], md: space[5], sm: space[4] };

export type ButtonProps = Omit<PressableProps, "children" | "style"> & {
  label: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Full width (sticky action bars, sheets, forms). */
  block?: boolean;
  loading?: boolean;
  /**
   * For a text button (`tertiary`, `destructiveTertiary`) that sits at an edge of a column: pulls the button out by its
   * own padding so the label lines up with the screen gutter and the text above it; the 48 dp touch target is kept.
   * `true` or `"start"` is the start edge, `"end"` the end edge (the right-hand button of a pair).
   */
  flush?: boolean | "start" | "end";
  /** Optional leading icon (Lucide through `Icon`), tinted like the label. Never the only content: `label` stays. */
  icon?: IconName;
};

/**
 * Buttons (Figma Components › Buttons): `primary` is the brand gradient with white text — one per screen, and never on a
 * gradient band (use `secondary` there); `secondary` is an outlined raised button; `tertiary` is text in the primary
 * colour; `destructive` is danger-filled. Label is a verb phrase; `icon` adds an optional leading glyph. Loading keeps the width and disables the button;
 * disabled uses the pressed fill with subtle text.
 */
export function Button({
  label,
  variant = "primary",
  size = "md",
  block,
  loading,
  disabled,
  icon,
  flush,
  ...rest
}: ButtonProps) {
  const { colors } = useApp();
  const spec = FILL[variant];
  const inactive = disabled || loading;
  const height = sizes.button[size];
  const gradientFill = variant === "primary" && !disabled;
  const textOnly = variant === "tertiary" || variant === "destructiveTertiary";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!inactive, busy: !!loading }}
      disabled={inactive}
      hitSlop={height < sizes.touchTarget ? (sizes.touchTarget - height) / 2 : undefined}
      {...rest}
      style={({ pressed }) => ({
        minHeight: height,
        paddingHorizontal: PADDING[size],
        borderRadius: size === "sm" ? radius.md : radius.lg,
        alignItems: "center",
        justifyContent: "center",
        alignSelf: block ? "stretch" : "flex-start",
        marginStart: flush && flush !== "end" && textOnly && !block ? -PADDING[size] : undefined,
        marginEnd: flush === "end" && textOnly && !block ? -PADDING[size] : undefined,
        overflow: "hidden",
        borderWidth: !disabled && spec.border ? 1 : 0,
        borderColor: spec.border ? colors[spec.border] : undefined,
        backgroundColor: disabled
          ? variant === "tertiary" || variant === "destructiveTertiary"
            ? "transparent"
            : colors.surfacePressed
          : gradientFill
            ? "transparent"
            : pressed && spec.pressed
              ? colors[spec.pressed]
              : spec.rest
                ? colors[spec.rest]
                : "transparent",
        opacity: (variant === "destructive" || gradientFill) && pressed ? 0.88 : 1,
      })}
    >
      {gradientFill && (
        <LinearGradient
          colors={gradient.colors}
          locations={gradient.locations}
          start={gradient.horizontal.start}
          end={gradient.horizontal.end}
          style={StyleSheet.absoluteFill}
        />
      )}
      <View
        style={{
          opacity: loading ? 0 : 1,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: space[2],
        }}
      >
        {icon ? (
          <Icon
            name={icon}
            size={size === "sm" ? "sm" : "md"}
            tone={disabled ? "textSubtle" : spec.spinner}
          />
        ) : null}
        <Text
          role={size === "sm" ? "labelStrong" : "buttonLarge"}
          tone={disabled ? "subtle" : spec.label}
          style={{ textAlign: "center" }}
        >
          {label}
        </Text>
      </View>
      {loading && (
        <ActivityIndicator
          color={colors[spec.spinner]}
          style={{ position: "absolute" }}
          aria-hidden
        />
      )}
    </Pressable>
  );
}
