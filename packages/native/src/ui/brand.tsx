import { gradient, layout, radius, space } from "@beavent/ui";
import { LinearGradient } from "expo-linear-gradient";
import type { ReactNode } from "react";
import { View } from "react-native";

import { useApp } from "../app-context";

import { IconButton } from "./icon-button";
import { Text } from "./text";

/**
 * The "beavent" wordmark (Figma Brand › Logo): lowercase Fraunces in the solid primary colour. The placeholder logo is the
 * type itself until the owner supplies one (DESIGN_PHILOSOPHY.md §8).
 */
export function Wordmark() {
  return (
    <Text role="headline" tone="primary" accessibilityRole="image" accessibilityLabel="Beavent">
      beavent
    </Text>
  );
}

/**
 * A brand band (Figma Cards › Featured band, Event page header): the brand gradient on a diagonal, white content, 20 dp
 * corners when `rounded`. A brand moment: at most one per screen, never with a gradient button on it (use `secondary`,
 * or the dark `inverse` button of the Figma featured band).
 */
export function GradientBand({
  children,
  rounded,
  padded = true,
}: {
  children: ReactNode;
  rounded?: boolean;
  padded?: boolean;
}) {
  return (
    <LinearGradient
      colors={gradient.colors}
      locations={gradient.locations}
      start={gradient.diagonal.start}
      end={gradient.diagonal.end}
      style={{
        borderRadius: rounded ? radius.xl : 0,
        overflow: "hidden",
        padding: padded ? layout.gutter : 0,
        gap: space[3],
      }}
    >
      {children}
    </LinearGradient>
  );
}

/**
 * Progress of a short flow (booking: services, time, review): one segment per step, the done and current ones in primary,
 * and "Step 2 of 3 · Lumière Hair & Beauty" under it. `text` is already translated.
 */
export function ProgressSteps({
  step,
  total,
  text,
}: {
  step: number;
  total: number;
  text: string;
}) {
  const { colors } = useApp();
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={text}
      accessibilityValue={{ min: 1, max: total, now: step }}
      style={{ gap: space[2] }}
    >
      <View style={{ flexDirection: "row", gap: space[2] }}>
        {Array.from({ length: total }, (_, i) => (
          <View
            key={i}
            style={{
              flex: 1,
              height: 4,
              borderRadius: radius.full,
              backgroundColor: i < step ? colors.primary : colors.border,
            }}
          />
        ))}
      </View>
      <Text role="bodySmall" tone="muted">
        {text}
      </Text>
    </View>
  );
}

/**
 * Header of a pushed or full-screen flow (Figma Navigation › Nav bar): back at the start, a centred title, close at the
 * end. Use under `Stack.Screen options={{ headerShown: false }}`; without it the stack header is the nav bar.
 */
export function NavBar({
  title,
  onBack,
  onClose,
  backLabel,
  closeLabel,
}: {
  title?: string;
  onBack?: () => void;
  onClose?: () => void;
  backLabel?: string;
  closeLabel?: string;
}) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", minHeight: 48, gap: space[2] }}>
      <View style={{ width: 48, alignItems: "flex-start" }}>
        {onBack ? (
          <IconButton icon="back" label={backLabel ?? ""} onPress={onBack} variant="plain" />
        ) : null}
      </View>
      <Text
        role="title2"
        accessibilityRole="header"
        style={{ flex: 1, textAlign: "center" }}
        lines={1}
      >
        {title ?? ""}
      </Text>
      <View style={{ width: 48, alignItems: "flex-end" }}>
        {onClose ? (
          <IconButton icon="close" label={closeLabel ?? ""} onPress={onClose} variant="plain" />
        ) : null}
      </View>
    </View>
  );
}
