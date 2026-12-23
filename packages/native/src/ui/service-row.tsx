import { borderWidth, radius, space } from "@beavent/ui";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";

import { useApp } from "../app-context";
import { selectionFeedback } from "../haptics";

import { Icon } from "./icon";
import { Text } from "./text";

/**
 * Service row (Figma Sheets, map and booking › Service row): name, "2 h 30 min · Includes wash", the all-in price, and a
 * round add button at the end — a plus when not chosen, a filled primary check when chosen. `children` (a chosen
 * service's sizes and add-ons) show below on a `surface` panel. `addLabel` is the spoken "Add Knotless braids" /
 * "Remove Knotless braids".
 */
export function ServiceRow({
  name,
  meta,
  price,
  selected,
  addLabel,
  onToggle,
  onPress,
  children,
}: {
  name: string;
  meta?: string;
  price?: string;
  selected: boolean;
  addLabel: string;
  onToggle: () => void;
  /** Tapping the text (a venue page's row opens details); defaults to toggling. */
  onPress?: () => void;
  children?: ReactNode;
}) {
  const { colors } = useApp();
  return (
    <View style={{ paddingVertical: space[3], gap: space[3] }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space[4] }}>
        <Pressable
          accessibilityRole="button"
          onPress={onPress ?? onToggle}
          style={{ flex: 1, gap: space[1], minHeight: 48, justifyContent: "center" }}
        >
          <Text role="bodyStrong">{name}</Text>
          {meta ? (
            <Text role="bodySmall" tone="muted">
              {meta}
            </Text>
          ) : null}
          {price ? (
            <Text role="bodyStrong" numeric>
              {price}
            </Text>
          ) : null}
        </Pressable>
        <Pressable
          accessibilityRole="checkbox"
          accessibilityLabel={addLabel}
          accessibilityState={{ checked: selected }}
          hitSlop={4}
          onPress={() => {
            selectionFeedback();
            onToggle();
          }}
          style={{
            width: 40,
            height: 40,
            borderRadius: radius.full,
            alignItems: "center",
            justifyContent: "center",
            borderWidth: selected ? 0 : borderWidth.input,
            borderColor: colors.borderStrong,
            backgroundColor: selected ? colors.primary : "transparent",
          }}
        >
          <Icon name={selected ? "check" : "plus"} tone={selected ? "onPrimary" : "text"} />
        </Pressable>
      </View>
      {children ? (
        <View
          style={{
            backgroundColor: colors.surface,
            borderRadius: radius.lg,
            paddingHorizontal: space[4],
            paddingVertical: space[2],
          }}
        >
          {children}
        </View>
      ) : null}
    </View>
  );
}
