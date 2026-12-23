import { elevation, radius, size as sizes, space } from "@beavent/ui";
import { Pressable, View } from "react-native";

import { useApp } from "../app-context";
import { selectionFeedback } from "../haptics";

import { Text } from "./text";

/**
 * Scope switch (Figma Components › Scope switch): the two things Beavent does, Beauty and Events, as a segmented control
 * under the Explore search. A `surface` track, the selected segment raised with the raised elevation; equal widths, each
 * a 48 dp target. The two are never mixed, so there is always exactly one selected and no "All".
 */
export function ScopeTabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
}: {
  tabs: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  /** Spoken name of the group ("Choose what to browse"). */
  label: string;
}) {
  const { colors, scheme } = useApp();
  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel={label}
      style={{
        flexDirection: "row",
        padding: space[1],
        gap: space[1],
        borderRadius: radius.lg,
        backgroundColor: colors.surface,
      }}
    >
      {tabs.map((tab) => {
        const selected = tab.value === value;
        return (
          <Pressable
            key={tab.value}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            onPress={() => {
              if (selected) return;
              selectionFeedback();
              onChange(tab.value);
            }}
            style={({ pressed }) => ({
              flex: 1,
              minHeight: sizes.touchTarget - space[2],
              alignItems: "center",
              justifyContent: "center",
              paddingHorizontal: space[2],
              borderRadius: radius.md,
              backgroundColor: selected ? colors.surfaceRaised : "transparent",
              opacity: pressed && !selected ? 0.7 : 1,
              ...(selected && scheme === "light" ? elevation.raised : null),
            })}
          >
            <Text role={selected ? "labelStrong" : "label"} tone={selected ? "default" : "muted"}>
              {tab.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
