import { size as sizes, space } from "@beavent/ui";
import { Pressable, StyleSheet, View } from "react-native";

import { useApp } from "../app-context";
import { selectionFeedback } from "../haptics";

import { Text } from "./text";

/**
 * Scope tabs (COMPONENT_GUIDELINES.md §5.3): the two things Beavent does, Beauty and Events, side by side under the
 * Explore search. Equal widths, each a 48 dp target; the selected tab is `labelStrong` with a 2 dp underline in the
 * text colour (selection here is navigation, not a choice inside a form). The two are never mixed, so there is always
 * exactly one selected and no "All".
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
  const { colors } = useApp();
  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel={label}
      style={{
        flexDirection: "row",
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: colors.border,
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
              minHeight: sizes.touchTarget,
              alignItems: "center",
              justifyContent: "center",
              paddingHorizontal: space[2],
              opacity: pressed ? 0.7 : 1,
              borderBottomWidth: 2,
              borderBottomColor: selected ? colors.text : "transparent",
              marginBottom: -StyleSheet.hairlineWidth,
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
