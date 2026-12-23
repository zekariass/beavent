import { duration, layout, radius, space, type ColorToken } from "@beavent/ui";
import { useEffect, type ReactNode } from "react";
import { View, type DimensionValue } from "react-native";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";

import { useApp } from "../app-context";

import { Button } from "./button";
import { Icon, type IconName } from "./icon";
import { Text } from "./text";

/**
 * Empty or error state (Figma States › Empty, Error): an optional round icon on `surface`, a bold title, a muted
 * explanation of why and what to do, and one action. Centred by default; `align="start"` for a state inside a list
 * section. No illustration.
 */
export function EmptyState({
  title,
  body,
  action,
  icon,
  align = "center",
}: {
  title: string;
  body?: string;
  action?: { label: string; onPress: () => void; variant?: "primary" | "secondary" };
  icon?: IconName;
  align?: "center" | "start";
}) {
  const { colors } = useApp();
  const center = align === "center";
  const text = center ? ({ textAlign: "center" } as const) : undefined;
  return (
    <View
      style={{
        gap: space[3],
        alignItems: center ? "center" : "flex-start",
        paddingVertical: center ? space[6] : 0,
      }}
    >
      {icon && (
        <View
          style={{
            width: 64,
            height: 64,
            borderRadius: radius.full,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: colors.surface,
          }}
        >
          <Icon name={icon} size="lg" tone="textMuted" />
        </View>
      )}
      <Text role="title2" style={text}>
        {title}
      </Text>
      {body && (
        <Text role="body" tone="muted" style={text}>
          {body}
        </Text>
      )}
      {action && (
        <View style={{ marginTop: space[1], alignSelf: center ? "stretch" : "flex-start" }}>
          <Button
            label={action.label}
            variant={action.variant ?? "secondary"}
            block={center}
            onPress={action.onPress}
          />
        </View>
      )}
    </View>
  );
}

type BannerTone = "info" | "success" | "warning" | "danger";
const BANNER: Record<BannerTone, { fill: ColorToken; icon: ColorToken; name: IconName }> = {
  info: { fill: "infoSubtle", icon: "info", name: "info" },
  success: { fill: "successSubtle", icon: "success", name: "success" },
  warning: { fill: "warningSubtle", icon: "warning", name: "warning" },
  danger: { fill: "dangerSubtle", icon: "danger", name: "error" },
};

/**
 * Notice (Figma Sheets, map and booking › Notice): four tones — info, warning, danger, success — a subtle fill, a
 * status-coloured icon (`icon` overrides the default glyph: a timer for a held time) and body text in `text`
 * (contrast rule in packages/ui). Colour is never the only signal: the icon carries the tone too.
 */
export function Banner({
  tone,
  icon,
  children,
}: {
  tone: BannerTone;
  icon?: IconName;
  children: ReactNode;
}) {
  const { colors } = useApp();
  const spec = BANNER[tone];
  return (
    <View
      accessibilityRole={tone === "danger" ? "alert" : undefined}
      style={{
        flexDirection: "row",
        gap: space[3],
        alignItems: "flex-start",
        paddingVertical: space[3],
        paddingHorizontal: space[4],
        borderRadius: radius.md,
        backgroundColor: colors[spec.fill],
      }}
    >
      <Icon name={icon ?? spec.name} tone={spec.icon} />
      <Text role="label" style={{ flex: 1 }}>
        {children}
      </Text>
    </View>
  );
}

/** Loading placeholder matching the final layout; slow opacity pulse, still under Reduce Motion. */
export function Skeleton({
  width = "100%",
  height = 16,
  rounded = "md",
}: {
  width?: DimensionValue;
  height?: number;
  /** Corner radius token: `lg` for image blocks, `full` for pills and avatars. */
  rounded?: "md" | "lg" | "full";
}) {
  const { colors } = useApp();
  const reduced = useReducedMotion();
  const opacity = useSharedValue(1);
  useEffect(() => {
    if (!reduced)
      opacity.value = withRepeat(withTiming(0.5, { duration: duration.slow * 4 }), -1, true);
  }, [reduced, opacity]);
  const animated = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        { width, height, borderRadius: radius[rounded], backgroundColor: colors.surface },
        animated,
      ]}
    />
  );
}

/** Skeleton for a list of rows (title + metadata line). */
export function SkeletonRows({ count = 3 }: { count?: number }) {
  return (
    <View style={{ gap: layout.sectionGap / 2 }} accessibilityLabel="…">
      {Array.from({ length: count }, (_, i) => (
        <View key={i} style={{ gap: space[2] }}>
          <Skeleton width="60%" height={18} />
          <Skeleton width="35%" height={14} />
        </View>
      ))}
    </View>
  );
}
