import { radius, space, type ColorToken } from "@beavent/ui";
import { View } from "react-native";

import { useApp } from "../app-context";

import { Text } from "./text";

export type StatusTone = "neutral" | "success" | "warning" | "danger" | "info" | "accent";

const TONE: Record<StatusTone, { fill: ColorToken; dot: ColorToken }> = {
  neutral: { fill: "surface", dot: "textMuted" },
  success: { fill: "successSubtle", dot: "success" },
  warning: { fill: "warningSubtle", dot: "warning" },
  danger: { fill: "dangerSubtle", dot: "danger" },
  // Postponed and similar: informational, not good or bad.
  info: { fill: "infoSubtle", dot: "info" },
  // "Next up": champagne, at most once per screen.
  accent: { fill: "accentSubtle", dot: "accent" },
};

/**
 * Status label (Figma Components › Status label): a small pill, a subtle fill, a status-coloured dot and the status in
 * words in `text` colour (colour is never the only signal). Tones: neutral, success, warning, danger (the four of the
 * system) plus info and accent for the rare informational and "next up" cases.
 */
export function StatusLabel({ tone = "neutral", label }: { tone?: StatusTone; label: string }) {
  const { colors } = useApp();
  const spec = TONE[tone];
  return (
    <View
      accessible
      accessibilityLabel={label}
      style={{
        flexDirection: "row",
        alignItems: "center",
        alignSelf: "flex-start",
        // A long label ("On sale from Wednesday, December 30, 2026 · 8:54 AM") wraps inside the pill instead of running past the screen edge.
        maxWidth: "100%",
        gap: space[1.5],
        paddingVertical: space[1],
        paddingHorizontal: space[2],
        borderRadius: radius.full,
        backgroundColor: colors[spec.fill],
      }}
    >
      <View
        style={{
          width: 6,
          height: 6,
          borderRadius: radius.full,
          backgroundColor: colors[spec.dot],
        }}
      />
      <Text role="caption" style={{ flexShrink: 1 }}>
        {label}
      </Text>
    </View>
  );
}
